import { Injectable } from "@nestjs/common";
import { DEFAULT_ANSWER, type StoryStats } from "@tg-rp-bot/shared";
import { planStoryCompaction, promptTokens } from "../compaction/story-compaction-plan.js";
import { buildStoryCompletion, compactComponentOn, storyPromptOrder } from "../generation/story-completion.js";
import { StoryContextService } from "../story-context.service.js";
import { StoryStatsRepository } from "./story-stats.repository.js";

/** Статистика истории для экрана настроек: токены, лимит контекста, доступность сжатия. */
@Injectable()
export class StoryStatsService {
  constructor(
    private readonly access: StoryContextService,
    private readonly stats: StoryStatsRepository,
  ) {}

  async get(userId: string, storyId: number): Promise<StoryStats> {
    const ctx = await this.access.requireContext(userId, storyId);
    // trim:false — намеренно НЕ урезаем историю: бар показывает «желаемый» объём, чтобы было видно
    // переполнение окна (used > limit → красный), хотя сама генерация историю урежет.
    const { msgs, compactComponentEnabled } = buildStoryCompletion(ctx, { trim: false });
    const tokensPrompt = promptTokens(msgs);
    const { preset } = ctx;
    const contextLimit = preset?.contextUnlimited ? null : (preset?.contextSize ?? null);
    const templateCompactEnabled = compactComponentOn(storyPromptOrder(ctx.template));
    const plan = planStoryCompaction(ctx);
    const tokens = await this.stats.tokenStats(userId, storyId, ctx.story.activeMessageId);
    return {
      ...tokens,
      tokensPrompt,
      contextLimit,
      tokensLive: plan.total,
      tokensMemory: compactComponentEnabled ? (ctx.memory?.tokens ?? 0) : 0,
      responseReserve: preset?.maxTokens ?? DEFAULT_ANSWER,
      compactReady: plan.ready,
      compactAvailable: templateCompactEnabled,
      compactReason: templateCompactEnabled ? null : "template_off",
      templateCompactEnabled,
    };
  }
}
