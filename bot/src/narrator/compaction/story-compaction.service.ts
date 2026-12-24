import { BadRequestException, ConflictException, HttpException, Injectable } from "@nestjs/common";
import { lastCompaction, type CompactionAction, type LastCompactionInput, type StoryMemory } from "@tg-rp-bot/shared";
import { llmHttpError } from "../../common/llm-http-error.js";
import { LlmService } from "../../llm/llm.service.js";
import type { ResponsesRequestOptions } from "../../llm/responses/types.js";
import { StoryContextService } from "../story-context.service.js";
import type { StoryContext } from "../generation/story-completion.js";
import { changed, CompactionsRepository } from "./compactions.repository.js";
import { compactionEnabled, planStoryCompaction } from "./story-compaction-plan.js";
import { applyMemoryPatch, memoryRequest, MemoryValidationError, validateMemory } from "./memory-patch.js";

function signature(c: StoryContext) {
  return JSON.stringify([
    c.story.activeMessageId,
    c.memory?.id,
    c.settings,
    c.preset,
    c.template,
    c.story.messages.map((m) => [m.id, m.content]),
  ]);
}

@Injectable()
export class StoryCompactionService {
  private readonly busy = new Map<number, "request" | "compacting">();
  constructor(
    private readonly access: StoryContextService,
    private readonly repo: CompactionsRepository,
    private readonly llm: LlmService,
  ) {}

  /** Взаимное исключение ручных сжатий и отправок, включая проверку повторной доставки. */
  async run<T>(storyId: number, requestId: string | undefined, action: () => Promise<T>) {
    const active = this.busy.get(storyId);
    if (active === "compacting") throw new ConflictException("Сжатие уже выполняется. Дождитесь завершения.");
    if (active) throw new ConflictException("Дождитесь завершения текущего запроса.");
    this.busy.set(storyId, "request");
    try {
      await this.repo.checkRequest(storyId, requestId);
      return await action();
    } finally {
      this.busy.delete(storyId);
    }
  }

  async compact(userId: string, storyId: number, requestId?: string, pointId?: number, versionId?: number | null) {
    await this.access.requireRow(userId, storyId);
    return this.run(storyId, requestId, async () => {
      const ctx = await this.access.requireContext(userId, storyId);
      if (
        (pointId != null && pointId !== ctx.story.activeMessageId) ||
        (versionId !== undefined && versionId !== (ctx.memory?.id ?? null))
      )
        throw changed();
      return this.step(userId, ctx, requestId);
    });
  }

  async changeLast(userId: string, storyId: number, action: CompactionAction, input: LastCompactionInput) {
    await this.access.requireRow(userId, storyId);
    const { requestId, pointId, versionId } = input;
    return this.run(storyId, requestId, async () => {
      const ctx = await this.access.requireContext(userId, storyId);
      if (ctx.story.activeMessageId !== pointId || ctx.memory?.id !== versionId || ctx.story.messages.at(-1)?.kind !== "beat")
        throw changed();
      if (!compactionEnabled(ctx)) throw new ConflictException("Сжатие истории выключено.");
      const { versions } = await this.repo.history(userId, storyId, pointId);
      if (versions[0]?.id !== versionId) throw changed();
      const last = lastCompaction(versions);
      if (!last) throw new ConflictException("В этой ветке ещё нет сжатий.");

      // Границы берём из первоначального сжатия, даже после нескольких перегенераций и правок автора.
      const beats = ctx.story.messages.filter((m) => m.kind === "beat");
      const before = last.base?.coveredThrough;
      const start = before == null ? 0 : beats.findIndex((m) => m.id === before) + 1;
      const end = beats.findIndex((m) => m.id === last.through);
      if ((before != null && !start) || end < start) throw changed();

      const original = { memory: last.base?.memory ?? "", pinned: ctx.memory.pinned };
      if (action === "undo") {
        try {
          validateMemory(original);
        } catch (error) {
          if (!(error instanceof MemoryValidationError)) throw error;
          throw new BadRequestException("Предыдущая память с текущими закреплениями превышает лимит. Сократите закрепления.");
        }
        return this.repo.save(userId, storyId, pointId, versionId, original, before ?? null, action, requestId);
      }

      const excerpt = beats
        .slice(start, end + 1)
        .map((m) => m.content)
        .join("\n\n");
      const fields = await this.updateMemory(userId, ctx, original, excerpt);
      return this.repo.save(userId, storyId, pointId, versionId, fields, last.through, action, requestId);
    });
  }

  async step(userId: string, ctx: StoryContext, requestId?: string) {
    const { id, activeMessageId: point } = ctx.story;
    const { ready, segment } = planStoryCompaction(ctx);
    if (!point || !ready || ctx.story.messages.at(-1)?.kind !== "beat")
      throw new ConflictException("Сжатие недоступно. Проверьте настройки и объём живой истории.");
    const excerpt = segment.map((m) => m.content).join("\n\n");
    const original = ctx.memory ?? { memory: "", pinned: "" };
    const fields = await this.updateMemory(userId, ctx, original, excerpt);
    return this.repo.save(userId, id, point, ctx.memory?.id ?? null, fields, segment.at(-1)!.id, "model", requestId);
  }

  /** После каждого ответа сверяем состояние ветки, даже если модель получила более раннюю память. */
  private async updateMemory(userId: string, ctx: StoryContext, original: StoryMemory, excerpt: string) {
    // Обычная отправка тоже может перейти к сжатию. Блокировку снимает run после записи версии.
    if (this.busy.has(ctx.story.id)) this.busy.set(ctx.story.id, "compacting");
    const input = { template: ctx.template, preset: ctx.preset, memory: original };
    const initial = signature(ctx);
    const ask = async (request: ResponsesRequestOptions) => {
      const result = await this.llm.respond(request).catch((e: unknown) => {
        throw e instanceof HttpException ? e : llmHttpError(e);
      });
      if (initial !== signature(await this.access.requireContext(userId, ctx.story.id))) throw changed();
      return result;
    };

    const result = await ask(memoryRequest(userId, input, excerpt));
    try {
      return applyMemoryPatch(original, result);
    } catch (error) {
      // Одна попытка исправления той же порции. Ошибки провайдера и записи сюда не попадают.
      if (!(error instanceof MemoryValidationError)) throw error;
      const retry = memoryRequest(userId, input, excerpt, { result, feedback: error.feedback });
      return applyMemoryPatch(original, await ask(retry));
    }
  }
}
