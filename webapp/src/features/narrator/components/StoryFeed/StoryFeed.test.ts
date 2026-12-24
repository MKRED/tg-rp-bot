import { MantineProvider } from "@mantine/core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { StoryFeed } from "./StoryFeed";

/** Первый кадр генерации, до получения текста ответа. */
function waitingFeed(kind: "continue" | "directive" | null) {
  const feed = createElement(StoryFeed, {
    storyId: 1,
    messages: kind ? [{ id: 2, kind } as never] : [],
    loading: false,
    error: null,
    onRetry: vi.fn(),
    streamingText: kind ? "" : null,
    renderMessage: () => "Открой письмо",
  });
  return renderToStaticMarkup(createElement(MantineProvider, { env: "test", children: createElement(MemoryRouter, null, feed) }));
}

describe("StoryFeed", () => {
  it("проверка и сжатие не создают признаков отправленного хода", () => {
    const html = waitingFeed(null);
    expect(html).not.toContain("Рассказчик пишет");
    expect(html).not.toContain("Открой письмо");
    expect(html).not.toContain("✦ ✦ ✦");
  });
  it("подтверждённая директива показывается один раз", () => {
    const html = waitingFeed("directive");
    expect(html.match(/Открой письмо/g)).toHaveLength(1);
    expect(html).toContain("Рассказчик пишет");
  });
  it("подтверждённое «Дальше» скрыто и отделяет сцену", () => {
    const html = waitingFeed("continue");
    expect(html).toMatch(/✦ ✦ ✦[\s\S]*Рассказчик пишет/);
    expect(html).not.toContain("Открой письмо");
  });
});
