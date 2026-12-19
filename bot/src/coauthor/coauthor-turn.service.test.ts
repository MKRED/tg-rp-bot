import { lastValueFrom } from "rxjs";
import { expect, it, vi } from "vitest";
import { SSE_EVENTS } from "@tg-rp-bot/shared";
import { emptyCoauthorState, type CoauthorState } from "./turn/state.js";
import { historyRevision } from "./turn/rewrite.js";

vi.mock("../logger.js", () => ({ default: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock("../db/index.js", () => ({ db: {}, schema: {} }));
vi.mock("../llm/llm.service.js", () => ({ LlmService: class {} }));
vi.mock("../web-search/web-search.service.js", () => ({ WebSearchService: class {} }));
vi.mock("../prompt/promptBuilder/index.js", () => ({ presetToCompletionOptions: () => ({}) }));

const { CoauthorTurnService } = await import("./coauthor-turn.service.js");

function setup(state: CoauthorState) {
  const chat = { id: 11, state, cardIds: [1], presetId: 2, systemPrompt: "", maxRounds: 3 };
  const saveState = vi.fn(async (_user, _id, next: CoauthorState) => {
    chat.state = next;
    return chat;
  });
  const respond = vi.fn().mockResolvedValue({ content: "replacement" });
  const service = new CoauthorTurnService(...[
    { findOne: async () => chat, saveState },
    { view: async (_user: string, saved: typeof chat) => saved },
    { findMany: async () => [{ id: 1, name: "Leyli", prompt: "", categories: [], referenceImages: [] }] },
    { findOne: async () => ({ contextSize: 32000 }) },
    { getDecryptedApiKey: async () => "test" },
    { get: async () => ({ maxSearchRounds: 0 }) },
    { respond }, {},
  ] as unknown as ConstructorParameters<typeof CoauthorTurnService>);
  return { service, saveState, respond };
}

it.each([false, true])("блокирует новое сообщение до явного ответа на вопросы или пропуска (skipped=%s)", async (skipped) => {
  const state = emptyCoauthorState();
  const questions = [{ question: "Какой характер?" }];
  const call = { id: "q", type: "function" as const, function: { name: "ask_user", arguments: JSON.stringify({ questions }) } };
  state.messages.push({ role: "user", content: "Создай героя" }, { role: "assistant", content: null, toolCalls: [call] });
  state.pending = { toolCallId: "q", questions, results: {} };
  state.reviewNotes.push("accepted Leyli → Speech");
  const original = structuredClone(state);
  const { service, saveState, respond } = setup(state);

  await expect(service.send("u", 11, "Другой запрос")).rejects.toMatchObject({ status: 409, response: "questions_pending" });
  expect(respond).not.toHaveBeenCalled();
  expect(saveState).not.toHaveBeenCalled();
  expect(state).toEqual(original);

  const input = skipped ? { skipped: true as const, note: "Реши сам" } : { skipped: false as const, answers: ["Смелый"] };
  expect((await lastValueFrom(await service.answer("u", 11, input))).type).toBe(SSE_EVENTS.done);
  expect(saveState.mock.calls[0]![2].pending).toBeUndefined();
  expect((await lastValueFrom(await service.send("u", 11, "Дальше"))).type).toBe(SSE_EVENTS.done);
  const saved = saveState.mock.calls[1]![2];
  expect(saved.messages.filter((m) => m.role === "user")).toEqual([
    { role: "user", content: "Создай героя" },
    { role: "user", content: "Дальше", review: "accepted Leyli → Speech" },
  ]);
});

it("при ошибке генерации сохраняет старую переписку, при повторе записывает только новое продолжение", async () => {
  const state = emptyCoauthorState();
  state.messages.push({ role: "user", content: "original" }, { role: "assistant", content: "old answer" });
  const original = structuredClone(state);
  const { service, saveState, respond } = setup(state);
  respond.mockRejectedValueOnce(new Error("offline"));
  const input = { turnIndex: 0, historyRevision: historyRevision(state), text: "edited" };
  await expect(service.rewrite("u", 11, { ...input, historyRevision: "stale" })).rejects.toMatchObject({ status: 409 });
  expect(respond).not.toHaveBeenCalled();
  expect((await lastValueFrom(await service.rewrite("u", 11, input))).type).toBe(SSE_EVENTS.error);
  expect(saveState).not.toHaveBeenCalled();
  expect(state).toEqual(original);
  expect((await lastValueFrom(await service.rewrite("u", 11, input))).type).toBe(SSE_EVENTS.done);
  expect(saveState).toHaveBeenCalledTimes(1);
  const saved = saveState.mock.calls[0]![2];
  expect(saved.messages[0]).toEqual({ role: "user", content: "edited" });
  expect(saved.messages.at(-1)).toEqual({ role: "assistant", content: "replacement" });
  expect(JSON.stringify(respond.mock.calls)).not.toContain("old answer");
});
