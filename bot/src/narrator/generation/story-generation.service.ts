import { BadRequestException, HttpException, Injectable, type MessageEvent } from "@nestjs/common";
import { SSE_EVENTS } from "@tg-rp-bot/shared";
import type { Observable } from "rxjs";
import { sseObservable } from "../../common/sse-observable.js";
import { type SseSink, streamCompletion, writeEvent, writeGenerationError } from "../../common/stream-completion.js";
import { LlmService } from "../../llm/llm.service.js";
import logger from "../../logger.js";
import { StoryCompactionService } from "../compaction/story-compaction.service.js";
import { inputBudget, estimateAutoSteps, promptTokens, withTurn } from "../compaction/story-compaction-plan.js";
import { StoryMessagesRepository } from "../messages/story-messages.repository.js";
import { StoryContextService } from "../story-context.service.js";
import { buildStoryCompletion, type StoryContext } from "./story-completion.js";

type StoryCompletion = ReturnType<typeof buildStoryCompletion> & {
  snapshot: { memoryVersionId: number | null; memoryEnabled: boolean };
  dropped: number;
};

function compactionNotice(directive: string, remaining: number, overflow: boolean) {
  const button = directive ? "Отправить" : "Дальше";
  if (!remaining) {
    return overflow
      ? `Для следующего сжатия мало истории. Нажмите «${button}». В запрос попадут только последние сообщения.`
      : `Сжатие завершено. Нажмите «${button}», чтобы продолжить историю.`;
  }
  if (remaining === 1) {
    return `Ход пока не отправлен. Осталось примерно одно сжатие. Нажмите «${button}» или «Сжать сейчас» в настройках.`;
  }
  const form = new Intl.PluralRules("ru").select(remaining);
  const unit = form === "one" ? "сжатие" : form === "few" ? "сжатия" : "сжатий";
  return `Ход пока не отправлен. Осталось примерно ${remaining} ${unit}. Каждое нажатие «${button}» или «Сжать сейчас» в настройках обработает одну порцию.`;
}

@Injectable()
export class StoryGenerationService {
  constructor(
    private readonly access: StoryContextService,
    private readonly messages: StoryMessagesRepository,
    private readonly compaction: StoryCompactionService,
    private readonly llm: LlmService,
  ) {}

  async advance(
    userId: string,
    storyId: number,
    directive: string,
    requestId?: string,
    pointId?: number,
  ): Promise<Observable<MessageEvent>> {
    const story = await this.access.requireRow(userId, storyId);
    const parent = story.activeMessageId;
    if (parent == null) throw new BadRequestException("Story has no active beat");
    return sseObservable("narrator advance", async (sink) => {
      try {
        await this.compaction.run(storyId, requestId, async () => {
          const ctx = await this.access.requireContext(userId, storyId);
          if (
            (pointId != null && pointId !== parent) ||
            ctx.story.activeMessageId !== parent ||
            ctx.story.messages.at(-1)?.kind !== "beat"
          )
            throw new BadRequestException("Активная ветка изменилась. Обновите историю.");
          const next = withTurn(ctx, directive);
          const full = buildStoryCompletion(next, { trim: false });
          const tokens = promptTokens(full.msgs);
          const steps = estimateAutoSteps(ctx, tokens);
          if (steps) {
            await writeEvent(sink, SSE_EVENTS.status, { phase: "compacting", steps });
            await this.compaction.step(userId, ctx, requestId);
            const updated = await this.access.requireContext(userId, storyId);
            const after = promptTokens(buildStoryCompletion(withTurn(updated, directive), { trim: false }).msgs);
            const excess = after - inputBudget(updated);
            const remaining = estimateAutoSteps(updated, after);
            const message = compactionNotice(directive, remaining, excess > 0);
            await writeEvent(sink, SSE_EVENTS.compacted, { remaining, message });
            return;
          }
          const completion = this.completion(next, tokens <= inputBudget(ctx) ? full : undefined);
          if (completion.dropped) await this.warnTrim(sink, completion.dropped);
          const turn = next.story.messages.at(-1)!;
          const steer = await this.messages.insert(userId, storyId, parent, "user", turn.kind, turn.content, {
            ...completion.snapshot,
            requestId,
          });
          try {
            await this.messages.setCursor(storyId, steer.id);
            await writeEvent(sink, SSE_EVENTS.userMessage, steer);
            await this.beat(sink, userId, storyId, steer.id, completion);
          } catch (err) {
            await this.messages.removeSubtree(userId, storyId, steer.id);
            throw err;
          }
        });
      } catch (err) {
        logger.error({ err, userId, storyId }, "Ошибка отправки хода");
        if (err instanceof HttpException) await writeEvent(sink, SSE_EVENTS.error, { message: err.message });
        else await writeGenerationError(sink, err);
      }
    });
  }

  private warnTrim(sink: SseSink, dropped: number) {
    return writeEvent(sink, SSE_EVENTS.historyTrimmed, {
      message: `В этот запрос не поместились ранние сообщения (${dropped}). Они сохранены в истории.`,
    });
  }

  /**
   * Новый бит-сиблинг под тем же user-ходом (директива переприменяется). Открытие регенерировать
   * нельзя: у него нет хода-родителя. Курсор поднимается на ход; при сбое подготовки или генерации
   * возвращается ровно туда, где стоял.
   */
  async regenerate(userId: string, storyId: number, msgId: number): Promise<Observable<MessageEvent>> {
    const { story, msg } = await this.access.requireMessage(userId, storyId, msgId);
    if (msg.role !== "assistant") throw new BadRequestException("Can only regenerate a beat");
    if (msg.parentId == null) throw new BadRequestException("Cannot regenerate the opening beat");
    const steerId = msg.parentId;
    const previous = story.activeMessageId;

    return sseObservable("narrator regenerate", async (sink) => {
      try {
        await this.compaction.run(storyId, undefined, async () => {
          await this.messages.setCursor(storyId, steerId);
          try {
            const completion = this.completion(await this.access.requireContext(userId, storyId));
            if (completion.dropped) await this.warnTrim(sink, completion.dropped);
            await this.beat(sink, userId, storyId, steerId, completion);
          } catch (error) {
            await this.restoreCursor(storyId, previous);
            throw error;
          }
        });
      } catch (err) {
        logger.error({ err, userId, storyId }, "Ошибка повторной генерации");
        if (err instanceof HttpException) await writeEvent(sink, SSE_EVENTS.error, { message: err.message });
        else await writeGenerationError(sink, err);
      }
    });
  }

  private completion(ctx: StoryContext, full?: ReturnType<typeof buildStoryCompletion>): StoryCompletion {
    let dropped = 0,
      missingTurn = false;
    const result =
      full ??
      buildStoryCompletion(ctx, {
        onTrim: (info) => {
          dropped = info.dropped;
          missingTurn = info.kept === 0;
        },
      });
    if (missingTurn || (!full && promptTokens(result.msgs) > inputBudget(ctx)))
      throw new BadRequestException("Директива и обязательные части запроса не помещаются. Сократите текст или увеличьте окно.");
    return {
      ...result,
      dropped,
      snapshot: { memoryVersionId: ctx.memory?.id ?? null, memoryEnabled: result.compactComponentEnabled },
    };
  }

  /** Генерирует бит-ответ на ход steerId, сохраняет, ставит курсор на него, пишет done. */
  private async beat(
    sink: SseSink,
    userId: string,
    storyId: number,
    steerId: number,
    completion: StoryCompletion,
  ): Promise<void> {
    const t0 = Date.now();
    const result = await streamCompletion(this.llm, sink, {
      messages: completion.msgs,
      ...completion.samplingOpts,
      userId,
      debugLabel: "narrator",
    });
    const beat = await this.messages.insert(userId, storyId, steerId, "assistant", "beat", result.content, completion.snapshot);
    await this.messages.moveCursorToLeaf(storyId, beat.id);
    logger.info({ durationMs: Date.now() - t0, userId, storyId, messageId: beat.id }, "Story beat generated");
    await writeEvent(sink, SSE_EVENTS.done, beat);
  }

  /** Курсор ровно на узел (без спуска к листу); сбой отката — лог, а не потеря исходной ошибки. */
  private async restoreCursor(storyId: number, messageId: number | null): Promise<void> {
    await this.messages
      .setCursor(storyId, messageId)
      .catch((err: unknown) => logger.warn({ err, storyId, messageId }, "Failed to restore story cursor"));
  }
}
