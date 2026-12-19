import { MantineProvider } from "@mantine/core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CoauthorInput } from "./CoauthorInput";

function renderInput(questionsPending: boolean, busy = false) {
  const input = createElement(CoauthorInput, { questionsPending, busy, onSend: vi.fn() });
  return renderToStaticMarkup(createElement(MantineProvider, { env: "test", children: input }));
}

describe("Поле чата Соавтора", () => {
  it("скрывает поле и кнопку отправки, пока ИИ ждёт ответа на вопросы", () => {
    const html = renderInput(true);
    expect(html).not.toContain("<textarea");
    expect(html).not.toContain('aria-label="Отправить"');
  });

  it.each([false, true])("показывает поле и кнопку без открытых вопросов (busy=%s)", (busy) => {
    const html = renderInput(false, busy);
    expect(html).toContain("<textarea");
    expect(html).toContain('aria-label="Отправить"');
  });
});
