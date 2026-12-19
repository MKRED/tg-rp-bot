import { describe, expect, it } from "vitest";
import type { CoauthorCard } from "../types/coauthor";
import { proposalToolLabels, stepLabel } from "./steps";

const cards = [{ id: 1, name: "Елена", blocks: [{ id: "fears", title: "Страхи", content: "" }] }] as unknown as CoauthorCard[];

describe("stepLabel", () => {
  it.each([
    ["edit_block", "Запись блока"],
    ["apply_patch", "Редактирование блока"],
  ] as const)("подпись %s постоянна с начала вызова, в том числе при замене", (tool, label) => {
    const target = { cardId: 1, blockId: "fears" };
    const step = { ...target, id: "e", kind: "edit", tool } as const;
    const expected = `${label}: Елена · Страхи`;
    expect(stepLabel({ ...step, status: "running" }, cards)).toBe(expected);
    for (const baseContent of ["", "Старый текст"]) {
      const proposal = { ...target, id: "p2", baseContent, content: "A", replacesProposalId: "p1", status: "pending" } as const;
      expect(stepLabel({ ...step, status: "done" }, cards, proposal)).toBe(expected);
    }
  });

  it("находит подпись в карточке по версии, даже когда карточка, блок и id вызова совпадают", () => {
    const step = { id: "e", kind: "edit", cardId: 1, blockId: "fears", status: "done" } as const;
    const labels = proposalToolLabels([
      { kind: "steps", steps: [{ ...step, tool: "edit_block", proposalId: "p1" }] },
      { kind: "assistant", text: "Уточню." },
      { kind: "steps", steps: [{ ...step, tool: "apply_patch", proposalId: "p2" }] },
    ]);
    expect(labels.get("p1")).toBe("Запись блока");
    expect(labels.get("p2")).toBe("Редактирование блока");
  });

  it("правка удалённой карточки не ломает подпись", () => {
    const edit = { id: "e", status: "done", kind: "edit", tool: "edit_block", cardId: 9, blockId: "x" } as const;
    expect(stepLabel(edit, cards)).toBe("Запись блока: блок удалён");
  });

  it("чтение карточки называет её", () => {
    expect(stepLabel({ id: "c", status: "running", kind: "card", cardId: 1 }, cards)).toBe("Читает карточку: Елена");
    expect(stepLabel({ id: "c", status: "done", kind: "card", cardId: 9 }, cards)).toBe("Прочитана карточка: карточка убрана из чата");
  });

  it("поиск показывает запрос", () => {
    expect(stepLabel({ id: "s", status: "running", kind: "search", query: "канон" }, cards)).toBe("Ищет в интернете: «канон»");
  });
});
