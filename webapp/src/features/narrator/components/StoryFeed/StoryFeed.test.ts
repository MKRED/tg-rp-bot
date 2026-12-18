import { MantineProvider } from "@mantine/core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { StoryFeed } from "./StoryFeed";

/** Первый кадр генерации, до получения текста ответа. */
function waitingFeed(pendingDirective: string | null) {
  const feed = createElement(StoryFeed, {
    storyId: 1,
    messages: [],
    loading: false,
    error: null,
    onRetry: vi.fn(),
    pendingDirective,
    streamingText: "",
    statusPhase: null,
    renderMessage: vi.fn(),
  });
  return renderToStaticMarkup(
    createElement(MantineProvider, { env: "test", children: createElement(MemoryRouter, null, feed) }),
  );
}

describe("StoryFeed до подтверждения хода", () => {
  it("сразу показывает директиву перед индикатором ответа, пока перевод ещё недоступен", () => {
    const html = waitingFeed("Открой письмо");
    expect(html).toMatch(/Открой письмо[\s\S]*Рассказчик пишет/);
    expect(html).not.toContain("Перевести директиву");
    expect(html).not.toContain("✦ ✦ ✦");
  });

  it("показывает разделитель и индикатор сразу после «Дальше», без чипа", () => {
    const html = waitingFeed("");
    expect(html).toMatch(/✦ ✦ ✦[\s\S]*Рассказчик пишет/);
    expect(html).not.toContain("lucide-clapperboard");
  });

  it("без нового хода не добавляет разделитель перед индикатором", () => {
    expect(waitingFeed(null)).not.toContain("✦ ✦ ✦");
  });
});
