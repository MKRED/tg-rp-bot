import { ConflictException, HttpException, Injectable } from "@nestjs/common";
import type { StoryMemory } from "@tg-rp-bot/shared";
import { llmHttpError } from "../../common/llm-http-error.js";
import { LlmService } from "../../llm/llm.service.js";
import type { ResponsesRequestOptions } from "../../llm/responses/types.js";
import { StoryContextService } from "../story-context.service.js";
import type { StoryContext } from "../generation/story-completion.js";
import { changed, CompactionsRepository } from "./compactions.repository.js";
import { planStoryCompaction } from "./story-compaction-plan.js";
import { applyMemoryPatch, memoryRequest, MemoryValidationError } from "./memory-patch.js";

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
  private readonly busy = new Set<number>();
  constructor(
    private readonly access: StoryContextService,
    private readonly repo: CompactionsRepository,
    private readonly llm: LlmService,
  ) {}

  /** Взаимное исключение ручных сжатий и отправок, включая проверку повторной доставки. */
  async run<T>(storyId: number, requestId: string | undefined, action: () => Promise<T>) {
    if (this.busy.has(storyId)) throw new ConflictException("Дождитесь завершения текущего запроса.");
    this.busy.add(storyId);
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

  /** Модель работает вне транзакции. После её ответа ещё раз проверяем ветку, текст и настройки. */
  async step(userId: string, ctx: StoryContext, requestId?: string) {
    const { id, activeMessageId: point } = ctx.story;
    const { ready, segment } = planStoryCompaction(ctx);
    if (!point || !ready || ctx.story.messages.at(-1)?.kind !== "beat")
      throw new ConflictException("Сжатие недоступно. Проверьте настройки и объём живой истории.");
    const excerpt = segment.map((m) => m.content).join("\n\n");
    const original = ctx.memory ?? { memory: "", pinned: "" };
    const initial = signature(ctx);
    const ask = async (request: ResponsesRequestOptions) => {
      const result = await this.llm.respond(request).catch((e: unknown) => {
        throw e instanceof HttpException ? e : llmHttpError(e);
      });
      if (initial !== signature(await this.access.requireContext(userId, id))) throw changed();
      return result;
    };

    const result = await ask(memoryRequest(userId, ctx, excerpt));
    let fields: StoryMemory;
    try {
      fields = applyMemoryPatch(original, result);
    } catch (error) {
      // Одна попытка исправления той же порции. Ошибки провайдера и записи сюда не попадают.
      if (!(error instanceof MemoryValidationError)) throw error;
      const retry = memoryRequest(userId, ctx, excerpt, { result, feedback: error.feedback });
      fields = applyMemoryPatch(original, await ask(retry));
    }
    return this.repo.save(userId, id, point, ctx.memory?.id ?? null, fields, segment.at(-1)!.id, "model", requestId);
  }
}
