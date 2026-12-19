import { describe, expect, it } from "vitest";
import { appendLiveText, resetLiveAttempt, upsertLiveStep, type CoauthorLiveItem, type CoauthorStep } from "@tg-rp-bot/shared";
import { liveShowsActivity } from "./liveTurn";

const running: CoauthorStep = { id: "e1", status: "running", kind: "edit", tool: "edit_block", cardId: 1, blockId: "fears" };
const done: CoauthorStep = { ...running, status: "done" };

describe("liveTurn", () => {
  it("текст дописывается к последнему куску, а после шага начинается новый", () => {
    let items = appendLiveText(appendLiveText([], "Hel"), "lo");
    expect(items).toEqual([{ kind: "assistant", text: "Hello" }]);
    items = upsertLiveStep(items, running);
    items = appendLiveText(items, "Next");
    expect(items.map((i) => i.kind)).toEqual(["assistant", "steps", "assistant"]);
  });

  it("шаг с тем же id обновляется на месте, даже если после него уже был текст", () => {
    const items = appendLiveText(upsertLiveStep([], running), "Text");
    expect(upsertLiveStep(items, done)).toEqual([
      { kind: "steps", steps: [done] },
      { kind: "assistant", text: "Text" },
    ]);
  });

  it("после текста завершает правку только в её группе, даже если id вызова повторился", () => {
    const items = appendLiveText(upsertLiveStep([], done), "Текст");
    const next = { ...running, blockId: "speech" };
    const finished = { ...next, status: "done" as const, proposalId: "p2" };
    expect(upsertLiveStep(upsertLiveStep(items, next), finished)).toEqual([
      ...items,
      { kind: "steps", steps: [finished] },
    ]);
    expect(upsertLiveStep(upsertLiveStep(items, next), { ...next, status: "failed" })).toEqual(items);
  });

  it("соседние шаги идут одним списком", () => {
    const second: CoauthorStep = { id: "s1", status: "running", kind: "search", query: "q" };
    expect(upsertLiveStep(upsertLiveStep([], running), second)).toEqual([{ kind: "steps", steps: [running, second] }]);
  });

  it("сброс убирает незавершённые шаги и текст текущей попытки, готовое остаётся", () => {
    const items: CoauthorLiveItem[] = [
      { kind: "steps", steps: [done, { id: "s1", status: "running", kind: "search", query: "q" }] },
      { kind: "assistant", text: "partial" },
    ];
    expect(resetLiveAttempt(items)).toEqual([{ kind: "steps", steps: [done] }]);
  });

  it("индикатор «думает» нужен, когда ничего не идёт", () => {
    expect(liveShowsActivity(undefined)).toBe(false);
    expect(liveShowsActivity({ kind: "steps", steps: [done] })).toBe(false);
    expect(liveShowsActivity({ kind: "steps", steps: [running] })).toBe(true);
    expect(liveShowsActivity({ kind: "assistant", text: "x" })).toBe(true);
  });
});
