import { describe, expect, it } from "vitest";
import type { CoauthorProposal } from "@tg-rp-bot/shared";
import { historyRevision, rewriteMessage } from "./rewrite.js";
import { emptyCoauthorState } from "./state.js";

const cards = (content = "base") => [{
  id: 1, name: "Leyli", brief: "", images: [],
  blocks: [{ id: "main", title: "Main", format: "", content }],
}];
const proposal = (id: string, status: CoauthorProposal["status"], blockId = "main"): CoauthorProposal => ({
  id, cardId: 1, blockId, baseContent: "base", content: id, status,
});
const call = (id: string, name: string) => ({ id, type: "function" as const, function: { name, arguments: "{}" } });

function setup() {
  const state = emptyCoauthorState(6);
  state.messages = [
    { role: "user", content: "same" },
    { role: "assistant", content: null, toolCalls: [call("a", "edit_block")] },
    { role: "tool", toolCallId: "a", content: '{"proposal_id":"p1"}' },
    { role: "assistant", content: "ok" },
    { role: "user", content: "same", review: "accepted Leyli → Speech" },
    { role: "assistant", content: null, toolCalls: [call("b", "apply_patch")] },
    { role: "tool", toolCallId: "b", content: '{"proposals":[{"proposal_id":"p2"},{"proposal_id":"p3"}]}' },
    { role: "user", content: "later" },
    { role: "assistant", content: null, toolCalls: [call("c", "edit_block"), call("q", "ask_user")] },
  ];
  state.pending = { questionSetId: "set1", toolCallId: "q", questions: [{ question: "Why?" }], results: { c: '{"proposal_id":"p4"}' } };
  state.proposals = [
    proposal("p1", "superseded"), proposal("p2", "superseded"), proposal("p3", "pending", "speech"),
    proposal("p4", "pending"), proposal("p5", "pending", "other"),
  ];
  return state;
}

describe("rewriteMessage", () => {
  it("заменяет выбранный ход, включая патч и незавершённые вопросы, восстанавливает старую правку", () => {
    const state = setup();
    const prefix = state.messages.slice(0, 4);
    const input = { turnIndex: 1, text: "new", historyRevision: historyRevision(state) };
    expect(rewriteMessage(state, cards(), input)).toBe(true);
    expect(state.messages).toEqual([...prefix, { role: "user", content: "new", review: "accepted Leyli → Speech" }]);
    expect(state.pending).toBeUndefined();
    expect(state.proposals).toEqual([proposal("p1", "pending"), proposal("p5", "pending", "other")]);
    expect(state.nextProposalId).toBe(6);
  });

  it("убирает правки нескольких раундов с одинаковым id вызова", () => {
    const state = setup();
    state.pending!.results.b = state.pending!.results.c!;
    delete state.pending!.results.c;
    const last = state.messages.at(-1)!;
    if ("toolCalls" in last) last.toolCalls[0]!.id = "b";
    rewriteMessage(state, cards(), { turnIndex: 0, text: "again", historyRevision: historyRevision(state) });
    expect(state.proposals.map((p) => p.id)).toEqual(["p5"]);
    expect(state.messages).toEqual([{ role: "user", content: "again" }]);
  });

  it("перегенерирует с тем же текстом, не возвращая устаревшую правку", () => {
    const state = setup();
    const current = cards("manual edit");
    expect(rewriteMessage(state, current, { turnIndex: 1, text: "same", historyRevision: historyRevision(state) })).toBe(true);
    expect(state.messages).toHaveLength(5);
    expect(state.proposals[0]?.status).toBe("superseded");
    expect(current).toEqual(cards("manual edit"));
  });

  it.each(["accepted", "rejected"] as const)("сохраняет решение %s в оставшейся части", (status) => {
    const state = setup();
    state.proposals[0]!.status = status;
    state.reviewNotes = [status + " Leyli → Main", "rejected Leyli → Speech"];
    rewriteMessage(state, cards(), { turnIndex: 1, text: "new", historyRevision: historyRevision(state) });
    expect(state.proposals[0]?.status).toBe(status);
    expect(state.messages.at(-1)).toMatchObject({ review: "accepted Leyli → Speech; " + status + " Leyli → Main" });
    expect(state.reviewNotes).toEqual([]);
  });

  it("не меняет историю при устаревшей вкладке или неверном номере хода", () => {
    const state = setup();
    const original = structuredClone(state);
    for (const turnIndex of [0, 9, -1]) {
      const revision = turnIndex === 0 ? historyRevision(emptyCoauthorState()) : historyRevision(state);
      expect(rewriteMessage(state, cards(), { turnIndex, text: "x", historyRevision: revision })).toBe(false);
      expect(state).toEqual(original);
    }
  });
});
