import { HttpException, type MessageEvent, NotFoundException } from "@nestjs/common";
import type { Observable } from "rxjs";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../logger.js", () => ({ default: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock("../../db/index.js", () => ({ db: {}, schema: {} }));
const streamCompletion = vi.hoisted(() => vi.fn());
vi.mock("../../common/stream-completion.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  streamCompletion,
}));
const { StoryGenerationService } = await import("./story-generation.service.js");
type A = ConstructorParameters<typeof StoryGenerationService>;

const ROW = { id: 5, activeMessageId: 10, templateId: 2, presetId: 3, bookId: 1 };
const CTX = {
  story: { id: 5, premise: "", activeMessageId: 10, messages: [{ id: 10, kind: "beat", role: "assistant", content: "Начало" }] },
  template: {
    promptOrder: [
      { id: "compact", enabled: true },
      { id: "history", enabled: true },
    ],
    continueMarker: "[Дальше!]",
    leadingUserMarker: "",
    systemPrompt: "test",
  },
  settings: { compactEnabled: true, compactAutoEnabled: true, compactPortion: 2000 },
  preset: null,
  entries: [],
  memory: null,
};
const full = () => ({
  ...CTX,
  preset: { contextSize: 15000, maxTokens: 2048 },
  story: {
    ...CTX.story,
    messages: Array.from({ length: 8 }, (_, i) => ({
      id: i + 3,
      role: "assistant",
      kind: "beat",
      content: " scene".repeat(2000),
    })),
  },
});

function setup() {
  const calls: string[] = [];
  let nextId = 100;
  const access = {
    requireRow: vi.fn().mockResolvedValue(ROW),
    requireMessage: vi.fn(),
    requireContext: vi.fn(async () => (calls.push("context"), CTX)),
  };
  const messages = {
    insert: vi.fn(async (_u: number, _s: number, parentId: number, role: string, kind: string, content: string) => {
      calls.push(`insert:${kind}`);
      return { id: nextId++, parentId, role, kind, content };
    }),
    setCursor: vi.fn(async (_s: number, id: number | null) => void calls.push(`setCursor:${id}`)),
    moveCursorToLeaf: vi.fn(async (_s: number, id: number) => void calls.push(`leaf:${id}`)),
    removeSubtree: vi.fn(async (_u: number, _s: number, id: number) => (calls.push(`remove:${id}`), true)),
  };
  const compaction = { run: vi.fn((_id, _request, action) => action()), step: vi.fn(async () => (calls.push("compact"), 1)) };
  const service = new StoryGenerationService(
    access as unknown as A[0],
    messages as unknown as A[1],
    compaction as unknown as A[2],
    {} as A[3],
  );
  return { service, access, messages, compaction, calls };
}

function collect(obs: Observable<MessageEvent>) {
  return new Promise<{ type: string; data: unknown }[]>((resolve) => {
    const events: { type: string; data: unknown }[] = [];
    obs.subscribe({
      next: (e) => events.push({ type: e.type!, data: JSON.parse(e.data as string) }),
      complete: () => resolve(events),
    });
  });
}

const httpError = async (p: Promise<unknown>) => {
  const err = (await p.catch((e: unknown) => e)) as HttpException;
  expect(err).toBeInstanceOf(HttpException);
  return { status: err.getStatus(), message: err.message };
};

beforeEach(() => {
  streamCompletion.mockReset().mockResolvedValue({ content: "Бит" });
});

describe("StoryGenerationService.advance", () => {
  it("директива — ход под последним битом, курсор на ход, бит под ходом → userMessage, done", async () => {
    const { service, messages, calls } = setup();
    const events = await collect(await service.advance(1, 5, "рыцарь входит"));
    expect(events.map((e) => e.type)).toEqual(["userMessage", "done"]);
    expect(messages.insert).toHaveBeenNthCalledWith(
      1,
      1,
      5,
      10,
      "user",
      "directive",
      "рыцарь входит",
      expect.objectContaining({ memoryVersionId: null, memoryEnabled: true }),
    );
    expect(calls).toEqual(["context", "insert:directive", "setCursor:100", "insert:beat", "leaf:101"]);
  });

  it("пусто — continue с маркером шаблона истории", async () => {
    const { service, messages } = setup();
    await collect(await service.advance(1, 5, ""));
    expect(messages.insert).toHaveBeenNthCalledWith(1, 1, 5, 10, "user", "continue", "[Дальше!]", expect.any(Object));
  });

  it("нет курсора — 400 до потока; чужая история — 404", async () => {
    const { service, access, messages } = setup();
    access.requireRow.mockResolvedValueOnce({ ...ROW, activeMessageId: null });
    expect(await httpError(service.advance(1, 5, "x"))).toEqual({ status: 400, message: "Story has no active beat" });
    access.requireRow.mockRejectedValueOnce(new NotFoundException("Story not found"));
    expect((await httpError(service.advance(1, 5, "x"))).status).toBe(404);
    expect(messages.insert).not.toHaveBeenCalled();
  });

  it("сбой генерации — висящий ход удаляется, событие error", async () => {
    const { service, messages } = setup();
    streamCompletion.mockRejectedValueOnce(new Error("boom"));
    const events = await collect(await service.advance(1, 5, "x"));
    expect(events.map((e) => e.type)).toEqual(["userMessage", "error"]);
    expect(messages.removeSubtree).toHaveBeenCalledWith(1, 5, 100);
  });

  it.each(["директива", ""])("одна порция без записи хода %s", async (directive) => {
    const { service, access, messages, calls } = setup();
    access.requireContext.mockResolvedValueOnce(full());
    const events = await collect(await service.advance("1", 5, directive));
    expect(events.map((e) => e.type)).toEqual(["status", "compacted"]);
    expect(events[0]).toMatchObject({ data: { phase: "compacting", steps: 2 } });
    expect(access.requireContext).toHaveBeenCalledTimes(2);
    expect(calls).toEqual(["compact", "context"]);
    expect(messages.insert).not.toHaveBeenCalled();
    expect(streamCompletion).not.toHaveBeenCalled();
  });
  it("ошибка сжатия не запускает генерацию", async () => {
    const { service, access, compaction, messages } = setup();
    access.requireContext.mockResolvedValueOnce(full());
    compaction.step.mockRejectedValueOnce(new Error("bad patch"));
    expect((await collect(await service.advance("1", 5, "x"))).map((e) => e.type)).toEqual(["status", "error"]);
    expect(messages.insert).not.toHaveBeenCalled();
  });
  it("если мало живой истории, предупреждаем и отвечаем", async () => {
    const { service, access } = setup();
    const ctx = full();
    ctx.settings = { ...ctx.settings, compactPortion: 10000 };
    access.requireContext.mockResolvedValueOnce(ctx);
    expect((await collect(await service.advance("1", 5, "x"))).map((e) => e.type)).toEqual([
      "historyTrimmed",
      "userMessage",
      "done",
    ]);
  });
  it("слишком длинная директива не теряется", async () => {
    const { service, access, messages } = setup();
    access.requireContext.mockResolvedValueOnce({ ...CTX, preset: { contextSize: 15000, maxTokens: 2048 } });
    expect((await collect(await service.advance("1", 5, " text".repeat(16000)))).map((e) => e.type)).toEqual(["error"]);
    expect(messages.insert).not.toHaveBeenCalled();
  });
});

describe("StoryGenerationService.regenerate", () => {
  const beat = (over: object = {}) => ({ story: ROW, msg: { id: 12, role: "assistant", kind: "beat", parentId: 11, ...over } });

  it("бит — курсор на его ход, новый бит-сиблинг под ходом", async () => {
    const { service, access, messages, calls } = setup();
    access.requireMessage.mockResolvedValue(beat());
    const events = await collect(await service.regenerate(1, 5, 12));
    expect(events.map((e) => e.type)).toEqual(["done"]);
    expect(calls).toEqual(["setCursor:11", "context", "insert:beat", "leaf:100"]);
    expect(messages.insert).toHaveBeenCalledWith(1, 5, 11, "assistant", "beat", "Бит", expect.any(Object));
  });

  it.each([
    { over: { role: "user", kind: "directive" }, message: "Can only regenerate a beat" },
    { over: { parentId: null }, message: "Cannot regenerate the opening beat" },
  ])("$message — 400, курсор не трогаем", async ({ over, message }) => {
    const { service, access, messages } = setup();
    access.requireMessage.mockResolvedValue(beat(over));
    expect(await httpError(service.regenerate(1, 5, 12))).toEqual({ status: 400, message });
    expect(messages.setCursor).not.toHaveBeenCalled();
  });

  it("сбой генерации — курсор ровно туда, где стоял (не к свежему листу)", async () => {
    const { service, access, messages } = setup();
    access.requireMessage.mockResolvedValue(beat());
    streamCompletion.mockRejectedValueOnce(new Error("boom"));
    const events = await collect(await service.regenerate(1, 5, 12));
    expect(events.map((e) => e.type)).toEqual(["error"]);
    expect(messages.setCursor).toHaveBeenLastCalledWith(5, 10);
    expect(messages.moveCursorToLeaf).not.toHaveBeenCalled();
  });

  it("контекст не собрался после подъёма курсора — курсор на место, событие error", async () => {
    const { service, access, messages } = setup();
    access.requireMessage.mockResolvedValue(beat());
    access.requireContext.mockRejectedValueOnce(new NotFoundException("Story not found"));
    expect((await collect(await service.regenerate(1, 5, 12))).map((e) => e.type)).toEqual(["error"]);
    expect(messages.setCursor).toHaveBeenLastCalledWith(5, 10);
  });
});

it("две отдельные порции, затем ровно один ход с последней памятью", async () => {
  const { service, access, compaction, messages } = setup();
  const context = full();
  access.requireContext.mockImplementation(async () => context);
  let version = 0;
  compaction.step.mockImplementation(async () => {
    version++;
    Object.assign(context, { memory: { memory: "updated", pinned: "", id: version, coveredThrough: version + 2 } });
    return 1;
  });
  for (const remaining of [1, 0]) {
    const events = await collect(await service.advance("u", 5, "test"));
    expect(events.at(-1)).toMatchObject({ type: "compacted", data: { remaining } });
    expect(messages.insert).not.toHaveBeenCalled();
  }
  const final = await collect(await service.advance("u", 5, "test"));
  expect(final.map((e) => e.type)).toEqual(["userMessage", "done"]);
  expect(compaction.step).toHaveBeenCalledTimes(2);
  expect(streamCompletion).toHaveBeenCalledTimes(1);
  expect(messages.insert).toHaveBeenCalledTimes(2);
  expect(messages.insert).toHaveBeenNthCalledWith(
    1,
    "u",
    5,
    10,
    "user",
    "directive",
    "test",
    expect.objectContaining({ memoryVersionId: 2 }),
  );
});
it("отклоняет директиву из другой ветки до сжатия или записи", async () => {
  const { service, messages, compaction } = setup();
  const events = await collect(await service.advance("1", 5, "Draft", undefined, 33));
  expect(events.map((e) => e.type)).toEqual(["error"]);
  expect(messages.insert).not.toHaveBeenCalled();
  expect(compaction.step).not.toHaveBeenCalled();
});
