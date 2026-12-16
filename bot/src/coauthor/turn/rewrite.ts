import { createHash } from "node:crypto";
import type { CoauthorRewriteInput } from "@tg-rp-bot/shared";
import { proposalIdsInHistory } from "./budget.js";
import type { CoauthorCardData } from "./prompt.js";
import { reviewNote } from "./proposals.js";
import type { CoauthorState } from "./state.js";

export function historyRevision(state: CoauthorState): string {
  return createHash("sha256").update(JSON.stringify(state)).digest("hex");
}

/** Меняет только рабочую копию. Сохранение — после успешной генерации, как у обычного сообщения. */
export function rewriteMessage(state: CoauthorState, cards: CoauthorCardData[], input: CoauthorRewriteInput): boolean {
  if (input.historyRevision !== historyRevision(state)) return false;
  let turn = -1;
  const start = state.messages.findIndex((m) => m.role === "user" && ++turn === input.turnIndex);
  const original = state.messages[start];
  if (original?.role !== "user") return false;

  const removed = new Set(proposalIdsInHistory(state.messages.slice(start), state.pending?.results));
  const affected = new Set<string>();
  state.proposals = state.proposals.filter((p) => {
    if (!removed.has(p.id)) return true;
    affected.add(`${p.cardId}:${p.blockId}`);
    return false;
  });

  // Рассматриваем только последнюю оставшуюся правку блока. Принятые и отклонённые не оживляем.
  const decisions = new Set<string>();
  for (let i = state.proposals.length - 1; i >= 0; i--) {
    const p = state.proposals[i]!;
    const last = affected.delete(`${p.cardId}:${p.blockId}`);
    const card = cards.find((c) => c.id === p.cardId);
    const block = card?.blocks.find((b) => b.id === p.blockId);
    if (!card || !block) continue;
    if (last && p.status === "superseded" && block.content === p.baseContent) p.status = "pending";
    if (p.status === "accepted" || p.status === "rejected") {
      decisions.add(reviewNote(p.status === "accepted", card.name, block.title));
    }
  }

  // Не переносим в новый запрос решения по удалённым предложениям.
  const notes = state.reviewNotes.filter((note) => decisions.has(note));
  const review = [original.review, ...notes].filter(Boolean).join("; ");
  state.messages.length = start;
  state.messages.push({ role: "user", content: input.text, ...(review && { review }) });
  delete state.pending;
  state.reviewNotes = [];
  return true;
}
