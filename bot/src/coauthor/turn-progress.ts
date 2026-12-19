import { appendLiveText, resetLiveAttempt, upsertLiveStep, type CoauthorFeedItem, type CoauthorLiveItem, type CoauthorStep } from "@tg-rp-bot/shared";
import { buildFeed } from "./turn/feed.js";
import type { CoauthorState } from "./turn/state.js";

/** Что происходит в идущем ходе: для страницы, обновлённой посреди него (она опрашивает GET). */
export interface TurnProgress {
  /** Копия состояния, которую ход меняет на месте: в БД она попадёт только в конце хода. */
  state: CoauthorState;
  /** Снимок до начала стрима. В state по мере работы уже попадают те же вызовы. */
  history: CoauthorFeedItem[];
  live: CoauthorLiveItem[];
}

/** В памяти процесса, как лок чата (chat-lock.ts): после рестарта идущих ходов нет. */
const progress = new Map<number, TurnProgress>();

export function startTurnProgress(chatId: number, state: CoauthorState): void {
  progress.set(chatId, { state, history: buildFeed(state), live: [] });
}

export function recordTurnStep(chatId: number, step: CoauthorStep): void {
  const entry = progress.get(chatId);
  if (entry) entry.live = upsertLiveStep(entry.live, step);
}

export function recordTurnText(chatId: number, text: string): void {
  const entry = progress.get(chatId);
  if (entry) entry.live = appendLiveText(entry.live, text);
}

export function resetTurnAttempt(chatId: number): void {
  const entry = progress.get(chatId);
  if (entry) entry.live = resetLiveAttempt(entry.live);
}

export function clearTurnProgress(chatId: number): void {
  progress.delete(chatId);
}

export function getTurnProgress(chatId: number): TurnProgress | undefined {
  return progress.get(chatId);
}
