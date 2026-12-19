import { MantineProvider } from "@mantine/core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { CoauthorChat, CoauthorProposal, CoauthorStep } from "../../types/coauthor";
import { StepsList } from "./StepsList";

const target = { cardId: 1, blockId: "character" };
const first: CoauthorProposal = {
  ...target, id: "p1", baseContent: "", content: "Смелый.", status: "superseded", replacesProposalId: null,
};

function renderStep(proposal: CoauthorProposal, tool: "edit_block" | "apply_patch", status: "running" | "done" = "done") {
  const chat = {
    cards: [{ id: 1, name: "Лев", imageCount: 0, blocks: [{ id: "character", title: "Характер", content: "" }] }],
    proposals: [proposal],
  } as CoauthorChat;
  const step: CoauthorStep = {
    ...target, kind: "edit", tool, id: "call", status, proposalId: status === "done" ? proposal.id : undefined,
  };
  const list = createElement(StepsList, { steps: [step], chat, onOpen: vi.fn() });
  return renderToStaticMarkup(createElement(MantineProvider, { env: "test", children: list }));
}

describe("Версии правки в ленте", () => {
  it.each([
    ["edit_block", "lucide-file-text"],
    ["apply_patch", "lucide-pen-line"],
  ] as const)("сохраняет иконку %s во время вызова, после завершения и после замены", (tool, icon) => {
    const pending = { ...first, status: "pending" } as const;
    const running = renderStep(pending, tool, "running");
    expect(running).toContain(icon);
    expect(running).toContain('aria-busy="true"');
    expect(running).toContain("mantine-Loader-root");
    expect(running).not.toContain("<button");
    const done = renderStep(pending, tool);
    expect(done).toContain(icon);
    expect(done).toContain("lucide-chevron-right");
    expect(done).not.toContain("mantine-Loader-root");
    expect(renderStep(first, tool)).toContain(icon);
  });

  it("оставляет заменённую запись обычным текстом без кнопки", () => {
    const html = renderStep(first, "edit_block");
    expect(html).toContain("Запись блока: Лев · Характер · заменено");
    expect(html).not.toContain("<button");
    expect(html).not.toContain("chevron-right");
  });

  it.each([
    ["pending", ""],
    ["accepted", " · принято"],
    ["rejected", " · отклонено"],
  ] as const)("даёт открыть повторную правку пустого блока со статусом %s", (status, suffix) => {
    const html = renderStep({ ...first, id: "p2", replacesProposalId: first.id, status }, "edit_block");
    expect(html).toContain(`Запись блока: Лев · Характер${suffix}</span>`);
    expect(html).toContain("<button");
  });

  it("при нескольких заменах промежуточная правка тоже не открывает блок", () => {
    const html = renderStep({ ...first, id: "p2", replacesProposalId: first.id }, "apply_patch");
    expect(html).toContain("Редактирование блока: Лев · Характер · заменено");
    expect(html).not.toContain("<button");
  });
});
