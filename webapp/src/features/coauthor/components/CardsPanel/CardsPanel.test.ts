import { MantineProvider } from "@mantine/core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { CoauthorChat, CoauthorStep } from "../../types/coauthor";
import { CardsPanel } from "./CardsPanel";

describe("Подпись правки в карточке", () => {
  it.each([
    ["edit_block", "Запись блока", "Уже есть текст"],
    ["apply_patch", "Редактирование блока", ""],
  ] as const)("показывает %s в потоке и после сохранения независимо от исходного текста", (tool, label, baseContent) => {
    const target = { cardId: 1, blockId: "main" };
    const step: CoauthorStep = { ...target, id: "call", kind: "edit", status: "done", tool, proposalId: "p2" };
    const group = { kind: "steps" as const, steps: [step] };
    for (const streaming of [true, false]) {
      const chat = {
        cards: [{ id: 1, name: "Лев", imageCount: 0, blocks: [{ id: "main", title: "Характер", content: baseContent }] }],
        proposals: [{ ...target, id: "p2", status: "pending", content: "Смелый.", baseContent }],
        feed: streaming ? [] : [group],
      } as CoauthorChat;
      const panel = createElement(CardsPanel, {
        chat, live: streaming ? [group] : [], busy: streaming, selectedCardId: 1,
        onSelect: vi.fn(), onReview: vi.fn(), onOpenBlock: vi.fn(),
      });
      const html = renderToStaticMarkup(createElement(MantineProvider, { env: "test", children: panel }));
      expect(html).toContain(label);
      expect(html.includes("Было")).toBe(Boolean(baseContent));
    }
  });
});
