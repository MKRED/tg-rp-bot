import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { AskUserQuestionsCarousel } from "../../../../shared/components/AskUserQuestionsCarousel";
import { useCoauthorActions } from "../../hooks/useCoauthorActions";
import type { CoauthorChat } from "../../types/coauthor";
import { CoauthorFeed } from "./CoauthorFeed";

vi.mock("@telegram-apps/sdk-react", () => ({ initData: { raw: () => undefined } }));
vi.mock("../../../../shared/toast", () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock("../../../../shared/components/AskUserQuestionsCarousel", () => ({ AskUserQuestionsCarousel: vi.fn(() => null) }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

function chatWithQuestions(questionSetId: string) {
  const questions = [{ question: "Какой характер?" }];
  return { id: 11, feed: [{ kind: "questions", questions, answers: null, questionSetId }] } as CoauthorChat;
}

it.each([false, true])("передаёт ID показанного набора и при конфликте обновляет чат без повтора (skipped=%s)", async (skipped) => {
  const current = chatWithQuestions("q2");
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json({ error: "questions_changed" }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ chat: current }));
  vi.stubGlobal("fetch", request);
  vi.spyOn(console, "error").mockImplementation(() => {});
  const setChat = vi.fn();
  function Tab() {
    const chat = chatWithQuestions("q1");
    const { answer, rewrite } = useCoauthorActions(chat.id, setChat);
    return createElement(CoauthorFeed, {
      chat, sendingText: null, live: [], thinking: false, editingDisabled: false,
      onAnswer: answer, onRewrite: rewrite, onOpenCard: vi.fn(), onSuggest: vi.fn(),
    });
  }
  renderToStaticMarkup(createElement(Tab));
  const carousel = vi.mocked(AskUserQuestionsCarousel).mock.lastCall![0];
  if (skipped) carousel.onSkipAll("Реши сам");
  else carousel.onSubmit(["Смелый"], "Дополнение");

  await vi.waitFor(() => expect(setChat).toHaveBeenCalledWith(current));
  expect(request).toHaveBeenCalledTimes(2);
  expect(request).toHaveBeenNthCalledWith(1, "/api/coauthor/11/answer", expect.objectContaining({ method: "POST" }));
  expect(JSON.parse(request.mock.calls[0]![1].body)).toEqual(skipped
    ? { questionSetId: "q1", skipped: true, note: "Реши сам" }
    : { questionSetId: "q1", skipped: false, answers: ["Смелый"], note: "Дополнение" });
  expect(request).toHaveBeenNthCalledWith(2, "/api/coauthor/11", expect.anything());
});
