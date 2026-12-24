import { DEFAULT_ANSWER } from "@tg-rp-bot/shared";
import type { MemoryVersion, StoryDetail, StorySettings } from "@tg-rp-bot/shared";
import type { GenerationPreset, NarratorTemplate, StoryPromptOrderItem } from "../../db/schema.js";
import type { PromptEntry } from "../../knowledge-books/entries/entries-prompt.repository.js";
import type { ChatMessage } from "../../llm/types.js";
import { matchesTriggerKeywords } from "../../prompt/keywordMatch.js";
import type { TrimInfo } from "../../prompt/budget.js";
import { presetToCompletionOptions } from "../../prompt/promptBuilder/index.js";
import {
  buildStoryMessages,
  DEFAULT_NARRATOR_PROMPT_ORDER,
  DEFAULT_NARRATOR_TEMPLATE,
  resolveNarratorMarkers,
} from "../../prompt/storyPromptBuilder/index.js";
import { normalizeStoryPromptOrder } from "../../prompt/storyPromptOrder.js";
import { liveTail } from "../compaction/live-tail.js";

export type StoryContext = {
  story: StoryDetail;
  template: NarratorTemplate | null;
  preset: GenerationPreset | null;
  settings: StorySettings;
  memory: MemoryVersion | null;
  replayEnabled?: boolean;
  entries: PromptEntry[];
};

/** Сэмплинг пресета для запроса к LLM; без пресета — пусто (дефолты провайдера). */
export type SamplingOptions = Partial<ReturnType<typeof presetToCompletionOptions>>;

/** Порядок компонентов шаблона; старые шаблоны без `compact` дополняются на дефолтную позицию. */
export function storyPromptOrder(template: NarratorTemplate | null): StoryPromptOrderItem[] {
  return template ? normalizeStoryPromptOrder(template.promptOrder) : DEFAULT_NARRATOR_PROMPT_ORDER;
}

/** Мастер-гейт сжатия в шаблоне: включён ли компонент `compact` в порядке промптов. */
export function compactComponentOn(promptOrder: StoryPromptOrderItem[]): boolean {
  return promptOrder.some((i) => i.id === "compact" && i.enabled);
}

/**
 * Книга знаний: always_on — всегда; keyword — если одно из триггер-слов встретилось среди последних
 * keywordDepth сообщений АКТИВНОГО ПУТИ (а не урезанной под бюджет истории): лорбук должен донести
 * факт, даже если само сообщение-триггер потом не поместилось в промпт.
 */
export function selectLorebook(entries: PromptEntry[], pathContents: string[]): string[] {
  return entries
    .filter(
      (e) => e.activation === "always_on" || matchesTriggerKeywords(pathContents.slice(-e.keywordDepth).join("\n"), e.keywords),
    )
    .map((e) => e.text)
    .filter((t) => t.trim());
}

/**
 * Запрос к LLM для narrator-генерации из текущего состояния истории. Последний ход может быть черновиком. trim:false — история целиком
 * (статистика/сжатие считают «желаемый» объём); compactComponentEnabled — для гейтов сжатия.
 */
export function buildStoryCompletion(
  ctx: StoryContext,
  opts: { trim?: boolean; onTrim?: (info: TrimInfo) => void } = {},
): { msgs: ChatMessage[]; samplingOpts: SamplingOptions; compactComponentEnabled: boolean } {
  const { story, template, preset, settings } = ctx;
  const promptOrder = storyPromptOrder(template);
  const { continueMarker, leadingUserMarker } = resolveNarratorMarkers(template);
  const compactEnabled = ctx.replayEnabled ?? (compactComponentOn(promptOrder) && settings.compactEnabled);
  const memory = compactEnabled ? ctx.memory : null;
  const history = liveTail(story.messages, memory);
  const msgs = buildStoryMessages({
    systemPrompt: template?.systemPrompt.trim() ? template.systemPrompt : DEFAULT_NARRATOR_TEMPLATE,
    auxiliarySystemPrompt: template?.auxiliarySystemPrompt ?? "",
    postHistoryInstruction: template?.postHistoryInstruction ?? "",
    premise: story.premise,
    lorebook: selectLorebook(
      ctx.entries,
      story.messages.map((m) => m.content),
    ),
    memory,
    promptOrder:
      ctx.replayEnabled === true ? promptOrder.map((i) => (i.id === "compact" ? { ...i, enabled: true } : i)) : promptOrder,
    mergeSystemPrompts: template?.mergeSystemPrompts ?? false,
    history,
    continueMarker,
    leadingUserMarker,
    contextUnlimited: preset?.contextUnlimited,
    contextSize: preset?.contextSize,
    maxTokens: preset?.maxTokens ?? DEFAULT_ANSWER,
    trim: opts.trim,
    onTrim: opts.onTrim,
  });
  return {
    msgs,
    samplingOpts: preset ? presetToCompletionOptions({ ...preset, maxTokens: preset.maxTokens ?? DEFAULT_ANSWER }) : {},
    compactComponentEnabled: compactEnabled,
  };
}
