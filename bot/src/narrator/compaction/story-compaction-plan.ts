import { DEFAULT_ANSWER, MEMORY_PORTION, type StoryMessage } from "@tg-rp-bot/shared";
import type { ChatMessage } from "../../llm/types.js";
import { PER_MESSAGE_OVERHEAD } from "../../prompt/budget.js";
import { resolveNarratorMarkers, storyHistoryContent } from "../../prompt/storyPromptBuilder/index.js";
import { countTokens } from "../../utils/index.js";
import { compactComponentOn, storyPromptOrder, type StoryContext } from "../generation/story-completion.js";
import { liveTail } from "./live-tail.js";

export function promptTokens(msgs: ChatMessage[]) {
  return msgs.reduce((sum, m) => sum + countTokens(m.content) + PER_MESSAGE_OVERHEAD, 0);
}
export function inputBudget({ preset }: StoryContext) {
  return !preset?.contextSize || preset.contextUnlimited ? Infinity : preset.contextSize - (preset.maxTokens ?? DEFAULT_ANSWER);
}

/** Порция заканчивается целым битом. Прошлые директивы в повествовании заменены маркером. */
export function selectPortion(costs: number[], beats: boolean[], size: number) {
  const total = costs.reduce((a, b) => a + b, 0);
  let sum = 0,
    end = 0,
    covered = 0;
  if (total >= 2 * size) {
    for (const [index, cost] of costs.entries()) {
      sum += cost;
      if (total - sum < size) break;
      if (beats[index] && (!end || Math.abs(sum - size) < Math.abs(covered - size))) {
        end = index + 1;
        covered = sum;
      }
      if (beats[index] && sum >= size) break;
    }
  }
  return { total, end, covered };
}

export function compactionEnabled(ctx: StoryContext) {
  return ctx.settings.compactEnabled && compactComponentOn(storyPromptOrder(ctx.template));
}

export function planStoryCompaction(ctx: StoryContext) {
  const enabled = compactionEnabled(ctx);
  const { continueMarker } = resolveNarratorMarkers(ctx.template);
  const live = liveTail(ctx.story.messages, enabled ? ctx.memory : null);
  const past = live.at(-1)?.role === "user" ? live.slice(0, -1) : live;
  const size = ctx.settings.compactPortion ?? MEMORY_PORTION.initial;
  const costs = past.map((m) => countTokens(storyHistoryContent(m, false, continueMarker)) + PER_MESSAGE_OVERHEAD);
  const { total, end, covered } = selectPortion(
    costs,
    past.map((m) => m.kind === "beat"),
    size,
  );
  const segment = past.slice(0, end).filter((m) => m.kind === "beat");
  return { enabled, size, total, covered, segment, ready: enabled && segment.length > 0 };
}

/** Прогноз до следующей проверки. Объём памяти и ближайшие границы битов могут измениться. */
export function estimateAutoSteps(ctx: StoryContext, tokens: number) {
  const excess = tokens - inputBudget(ctx);
  if (!ctx.settings.compactAutoEnabled || excess < 0) return 0;
  const plan = planStoryCompaction(ctx);
  if (!plan.ready) return 0;
  const needed = Math.floor(excess / plan.size) + 1;
  const available = Math.floor(plan.total / plan.size) - 1;
  return Math.min(needed, available);
}

/** Для расчёта и генерации используем один путь с одним виртуальным ходом. */
export function withTurn(ctx: StoryContext, directive: string): StoryContext {
  const { story } = ctx;
  const turn: StoryMessage = {
    id: -1,
    role: "user",
    kind: directive ? "directive" : "continue",
    parentId: story.activeMessageId,
    content: directive || resolveNarratorMarkers(ctx.template).continueMarker,
    translations: null,
    createdAt: "",
    siblingCount: 1,
    siblingIndex: 0,
    siblings: [],
  };
  return { ...ctx, story: { ...story, messages: [...story.messages, turn] } };
}
