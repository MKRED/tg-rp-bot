import { describe, expect, it } from "vitest";
import { emptyCoauthorState, parseCoauthorState, serializeCoauthorState } from "./state.js";

describe("parseCoauthorState", () => {
  it("даёт старой паузе один ID при повторном чтении и сохраняет его вместе с результатами инструментов", () => {
    const pending = { toolCallId: "q", questions: [{ question: "Кто герой?" }], results: { edit: '{"ok":true}' } };
    const raw = JSON.stringify({ ...emptyCoauthorState(), pending });
    const state = parseCoauthorState(raw);
    const id = state.pending!.questionSetId;
    expect(id).toMatch(/^[a-f0-9]{64}$/);
    expect(parseCoauthorState(raw).pending).toEqual({ ...pending, questionSetId: id });
    state.reviewNotes.push("accepted Leyli → Speech");
    expect(parseCoauthorState(serializeCoauthorState(state)).pending).toEqual({ ...pending, questionSetId: id });
  });

  it("восстанавливает версии старых чатов отдельно по каждому блоку до решения автора", () => {
    const base = { cardId: 1, blockId: "main", baseContent: "", content: "A", status: "superseded" };
    const proposals = [
      { ...base, id: "p1" },
      { ...base, id: "p2", cardId: 2 },
      { ...base, id: "p3", blockId: "voice" },
      { ...base, id: "p4" },
      { ...base, id: "p5", status: "rejected" },
      { ...base, id: "p6", status: "pending" },
      { ...base, id: "p7", cardId: 2, status: "pending", replacesProposalId: null },
    ];
    const state = parseCoauthorState(JSON.stringify({ proposals }));
    expect(state.proposals.map((p) => p.replacesProposalId)).toEqual([null, null, null, "p1", "p4", null, null]);
  });
});

describe("serializeCoauthorState", () => {
  it("рассуждение сохраняется только у текущего хода — его требует продолжение после вопросов", () => {
    const state = emptyCoauthorState();
    const call = (id: string) => [{ id, type: "function" as const, function: { name: "list_cards", arguments: "{}" } }];
    state.messages.push(
      { role: "user", content: "a" },
      { role: "assistant", content: null, toolCalls: call("x"), reasoning: "old" },
      { role: "tool", toolCallId: "x", content: "{}" },
      { role: "user", content: "b" },
      { role: "assistant", content: null, toolCalls: call("y"), reasoning: "live" },
    );
    const saved = parseCoauthorState(serializeCoauthorState(state)).messages;
    expect(saved[1]).not.toHaveProperty("reasoning");
    expect(saved[4]).toMatchObject({ reasoning: "live" });
  });
});
