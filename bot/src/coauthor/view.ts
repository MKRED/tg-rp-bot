import type { CoauthorChat } from "@tg-rp-bot/shared";
import type { Card } from "../db/schema.js";
import { orderedCards, toCardData, toCardView } from "./card-data.js";
import type { CoauthorChatRecord } from "./coauthor.repository.js";
import type { TurnProgress } from "./turn-progress.js";
import { visibleHistory } from "./turn/card-context/index.js";
import { historyRevision } from "./turn/rewrite.js";
import { buildFeed } from "./turn/feed.js";

/**
 * Чат для клиента. Правки отдаются только по карточкам, которые ещё в чате: у удалённой карточки
 * их всё равно не применить. lastError — только когда хода сейчас нет.
 *
 * Пока ход идёт, показываем ту же последовательность шагов и текста, которую получает клиент с потоком.
 */
export function toChatView(
  record: CoauthorChatRecord,
  cards: Card[],
  historyTokenBudget: number | null,
  running: boolean,
  lastError?: string,
  progress?: TurnProgress,
): CoauthorChat {
  const visible = orderedCards(record.cardIds, cards);
  const visibleIds = new Set(visible.map((c) => c.id));
  const state = progress?.state ?? record.state;
  const { historyUsage } = visibleHistory(
    state.messages, visible.map(toCardData), state.proposals, historyTokenBudget,
  );
  return {
    id: record.id,
    historyRevision: historyRevision(record.state),
    name: record.name,
    cardIds: record.cardIds,
    cards: visible.map(toCardView),
    presetId: record.presetId,
    systemPrompt: record.systemPrompt,
    useWebSearch: record.useWebSearch,
    useImages: record.useImages,
    maxRounds: record.maxRounds,
    maxEdits: record.maxEdits,
    maxQuestions: record.maxQuestions,
    historyUsage: { ...historyUsage },
    feed: progress ? [...progress.history, ...progress.live] : buildFeed(state),
    proposals: state.proposals.filter((p) => visibleIds.has(p.cardId)),
    running,
    ...(!running && lastError && { lastError }),
  };
}
