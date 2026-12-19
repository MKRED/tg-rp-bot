import { describe, expect, it, vi } from "vitest";
import type { ResponsesCompleter, ResponsesRequestOptions, ResponsesResult } from "../../llm/responses/types.js";
import type { ToolCall } from "../../llm/types.js";

vi.mock("../../logger.js", () => ({ default: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));

const { runCoauthorTurn } = await import("./turn-loop.js");
const { emptyCoauthorState, parseCoauthorState, serializeCoauthorState } = await import("./state.js");
const { buildFeed } = await import("./feed.js");
const { startTurnProgress, recordTurnStep, recordTurnText, resetTurnAttempt, getTurnProgress, clearTurnProgress } =
  await import("../turn-progress.js");
const { renderCard } = await import("./card-context/index.js");
type CardData = import("./prompt.js").CoauthorCardData;
type State = import("./state.js").CoauthorState;

const cards = [{ id: 1, name: "Elena", brief: "", images: [], blocks: [{ id: "fears", title: "Fears", format: "", content: "" }] }];

const call = (id: string, name: string, args: unknown): ToolCall => ({
  id,
  type: "function",
  function: { name, arguments: JSON.stringify(args) },
});

/** Фейковая модель: отдаёт ответы по очереди и запоминает запросы. */
function fakeLlm(replies: ResponsesResult[]) {
  const requests: ResponsesRequestOptions[] = [];
  const llm: ResponsesCompleter = {
    respond: async (options) => {
      requests.push(options);
      return replies.shift() ?? { content: "fallback", model: "m" };
    },
  };
  return { llm, requests };
}

/** Прошлый ход, в котором модель прочитала карточки: править можно только прочитанное. */
function readCards(state: State, read: CardData[]) {
  state.messages.push(
    { role: "user", content: "Open" },
    { role: "assistant", content: null, toolCalls: read.map((c) => call(`r${c.id}`, "get_card", { card_id: c.id })) },
    ...read.map((c) => ({ role: "tool" as const, toolCallId: `r${c.id}`, content: renderCard(c, []) })),
    { role: "assistant", content: "Read." },
  );
}

/** Результат вызова по id: в истории есть и чтение карточек, и синтетический list_cards. */
const toolResult = (state: State, id: string) =>
  JSON.parse(state.messages.find((m) => m.role === "tool" && m.toolCallId === id)!.content as string);

const params = (llm: ResponsesCompleter, opts: { state?: State; cards?: CardData[]; read?: boolean } = {}) => {
  const state = opts.state ?? emptyCoauthorState();
  const open = opts.cards ?? cards;
  if (opts.read !== false) readCards(state, open);
  state.messages.push({ role: "user", content: "Fill Elena's fears" });
  return {
    llm,
    baseOptions: { userId: "u" },
    historyTokenBudget: 10_000,
    customPrompt: "",
    cards: open,
    state,
    webSearch: null,
    maxSearchRounds: 0,
    withImages: false,
    limits: { maxRounds: 8, maxEdits: 24, maxQuestions: 2 },
  };
};

describe("runCoauthorTurn", () => {
  it("при повторе, опросе и после сохранения шаги остаются на своих местах между фрагментами текста", async () => {
    const read = call("read", "get_card", { card_id: 1 });
    const edit = (content: string) => call("edit", "edit_block", { card_id: 1, block_id: "fears", content });
    let round = 0;
    const llm: ResponsesCompleter = {
      respond: async (_options, text, reset, step) => {
        round++;
        if (round === 1) return { model: "m", content: "", toolCalls: [read] };
        if (round === 2) return { model: "m", content: "", toolCalls: [edit("Storms")] };
        if (round === 3) {
          const change = edit("Rain");
          text?.("Сбой");
          step?.({ id: change.id, ...change.function });
          reset?.();
          text?.("Уточню.");
          step?.({ id: change.id, ...change.function });
          text?.("Готово.");
          return { model: "m", content: "Уточню.Готово.", toolCalls: [change] };
        }
        return { model: "m", content: " Обе правки." };
      },
    };
    const p = params(llm, { read: false });
    const id = 71;
    startTurnProgress(id, p.state);
    try {
      await runCoauthorTurn({
        ...p,
        onStep: (step) => recordTurnStep(id, step),
        onToken: (text) => recordTurnText(id, text),
        onReset: () => resetTurnAttempt(id),
      });
      const saved = buildFeed(parseCoauthorState(serializeCoauthorState(p.state)));
      const progress = getTurnProgress(id)!;
      expect([...progress.history, ...progress.live]).toEqual(saved);
      expect(saved).toMatchObject([
        { kind: "user" },
        { kind: "steps", steps: [{ kind: "cards" }, { kind: "card" }, { kind: "edit", tool: "edit_block", proposalId: "p1" }] },
        { kind: "assistant", text: "Уточню." },
        { kind: "steps", steps: [{ kind: "edit", tool: "edit_block", proposalId: "p2" }] },
        { kind: "assistant", text: "Готово. Обе правки." },
      ]);
    } finally {
      clearTurnProgress(id);
    }
  });

  it.each([1, null])("применяет бюджет %s к запросу и отметке о чтении карточки", async (historyTokenBudget) => {
    const { llm, requests } = fakeLlm([{ content: "Done.", model: "m" }]);
    const p = params(llm);
    await runCoauthorTurn({ ...p, historyTokenBudget });
    const input = JSON.stringify(requests[0]!.input);
    expect(input.includes("Read.")).toBe(historyTokenBudget === null);
    const list = toolResult(p.state, "list_cards_auto_2");
    expect(list.cards[0].read ?? false).toBe(historyTokenBudget === null);
  });

  it("свой стиль работы не переопределяется описаниями инструментов, поиск расходуется на всё сообщение", async () => {
    const { llm, requests } = fakeLlm([
      { content: "", model: "m", toolCalls: [call("s1", "web_search", { query: "Elena" })] },
      { content: "", model: "m", toolCalls: [call("s2", "web_search", { query: "Elena fears" })] },
      { content: "Done.", model: "m" },
    ]);
    const p = {
      ...params(llm),
      customPrompt: "Ask about minor details. Search only on request.",
      webSearch: { search: async () => [] },
      maxSearchRounds: 2,
    };
    await runCoauthorTurn(p);
    const first = JSON.stringify(requests[0]!.tools);
    expect(first).toContain("Remaining searches for this user message: 2");
    expect(first).toContain("title, url, content");
    expect(first).not.toMatch(/Use it BEFORE|decide them yourself|Mark the option|Budget for this block/);
    expect(first).toContain("Only one call can pause a round");
    expect(toolResult(p.state, "s1").searches_left).toBe(1);
    expect(JSON.stringify(requests[1]!.tools)).toContain("Remaining searches for this user message: 1");
    expect(JSON.stringify(requests[2]!.tools)).not.toContain("web_search");
  });

  it("edit_block → правка, затем текст — ход завершён", async () => {
    const { llm, requests } = fakeLlm([
      { content: "", model: "m", toolCalls: [call("e1", "edit_block", { card_id: 1, block_id: "fears", content: "Storms" })], reasoningContent: "think" },
      { content: "Proposed.", model: "m" },
    ]);
    const p = params(llm);
    expect(await runCoauthorTurn(p)).toBe("done");
    expect(p.state.proposals).toHaveLength(1);
    expect(p.state.messages.at(-1)).toEqual({ role: "assistant", content: "Proposed." });
    // Живой reasoning уходит обратно во втором запросе хода — элементом перед вызовом.
    const input = requests[1]!.input;
    const reasoningAt = input.findIndex((i) => "type" in i && i.type === "reasoning" && i.content[0]!.text === "think");
    expect(reasoningAt).toBeGreaterThan(0);
    expect(input[reasoningAt + 1]).toMatchObject({ type: "function_call", call_id: "e1" });
  });

  it("ask_user вместе с edit_block — пауза, результат правки отложен", async () => {
    const { llm } = fakeLlm([
      {
        content: "",
        model: "m",
        toolCalls: [
          call("a1", "ask_user", { questions: [{ question: "Tone?" }] }),
          call("e1", "edit_block", { card_id: 1, block_id: "fears", content: "Storms" }),
        ],
      },
    ]);
    const p = params(llm);
    expect(await runCoauthorTurn(p)).toBe("questions");
    expect(p.state.pending?.toolCallId).toBe("a1");
    expect(JSON.parse(p.state.pending!.results.e1!).ok).toBe(true);
    expect(p.state.messages.at(-1)!.role).toBe("assistant");
  });

  it("модель зовёт инструменты бесконечно — последний раунд без tools", async () => {
    const loop = Array.from({ length: 20 }, (_, i) => ({
      content: "",
      model: "m",
      toolCalls: [call(`g${i}`, "get_cards", {})],
    }));
    const { llm, requests } = fakeLlm(loop);
    const p = params(llm);
    expect(await runCoauthorTurn(p)).toBe("done");
    expect(requests).toHaveLength(8);
    expect(requests.at(-1)!.tools).toBeUndefined();
  });

  it("шаг объявляется по дельтам один раз и завершается итоговым статусом", async () => {
    const args = JSON.stringify({ card_id: 1, block_id: "fears", content: "Storms" });
    const steps: unknown[] = [];
    const replies: ResponsesResult[] = [
      { content: "", model: "m", toolCalls: [call("e1", "edit_block", { card_id: 1, block_id: "fears", content: "Storms" })] },
      { content: "Ok", model: "m" },
    ];
    const llm: ResponsesCompleter = {
      respond: async (_options, _onChunk, _onReset, onToolCall) => {
        if (replies.length === 1) return replies.shift()!;
        // Две дельты после того, как id уже читаются: шаг не должен задвоиться.
        onToolCall?.({ id: "e1", name: "edit_block", arguments: args.slice(0, -5) });
        onToolCall?.({ id: "e1", name: "edit_block", arguments: args });
        return replies.shift()!;
      },
    };
    const p = params(llm);
    let proposalsAtDone = -1;
    await runCoauthorTurn({
      ...p,
      onStep: (step) => {
        steps.push(step);
        if (step.status === "done") proposalsAtDone = p.state.proposals.length;
      },
    });
    expect(steps).toEqual([
      { id: "list_cards_auto_2", kind: "cards", status: "done" },
      { id: "e1", status: "running", kind: "edit", tool: "edit_block", cardId: 1, blockId: "fears" },
      { id: "e1", status: "done", kind: "edit", tool: "edit_block", cardId: 1, blockId: "fears", proposalId: "p1" },
    ]);
    // Клиент берёт снимок правок в момент шага done — правка уже должна быть там.
    expect(proposalsAtDone).toBe(1);
  });

  it("ответ оборван лимитом — последний вызов не выполняется, модель узнаёт причину", async () => {
    const { llm } = fakeLlm([
      {
        content: "",
        model: "m",
        incompleteReason: "max_output_tokens",
        toolCalls: [
          call("e1", "edit_block", { card_id: 1, block_id: "fears", content: "Storms" }),
          { id: "e2", type: "function", function: { name: "edit_block", arguments: '{"card_id": 1, "block_id": "fears", "content": "Sto' } },
        ],
      },
      { content: "Ok", model: "m" },
    ]);
    const p = params(llm);
    expect(await runCoauthorTurn(p)).toBe("done");
    expect(toolResult(p.state, "e1").ok).toBe(true);
    expect(toolResult(p.state, "e2").error).toContain("token limit");
  });

  it("без дельт шаг всё равно появляется, ошибка инструмента — failed", async () => {
    const steps: Array<{ status: string }> = [];
    const { llm } = fakeLlm([
      { content: "", model: "m", toolCalls: [call("e1", "edit_block", { card_id: 99, block_id: "x", content: "y" })] },
      { content: "Ok", model: "m" },
    ]);
    await runCoauthorTurn({ ...params(llm), onStep: (step) => steps.push(step) });
    expect(steps.map((s) => s.status)).toEqual(["done", "running", "failed"]);
  });
});

describe("runCoauthorTurn — apply_patch и лимиты", () => {
  const sisters = [
    { id: 3, name: "Lira", brief: "", images: [], blocks: [{ id: "main", title: "Main", format: "", content: "- Eyes: green" }] },
    { id: 4, name: "Ada", brief: "", images: [], blocks: [{ id: "main", title: "Main", format: "", content: "- Eyes: green too" }] },
  ];
  const patchCall = (id: string, input: string): ToolCall => ({ id, type: "custom", function: { name: "apply_patch", arguments: input } });
  const both =
    "*** Begin Patch\n*** Update File: cards/3/main.md\n@@\n-- Eyes: green\n+- Eyes: grey\n" +
    "*** Update File: cards/4/main.md\n@@\n-- Eyes: green too\n+- Eyes: grey too\n*** End Patch";

  it("передаёт инструмент каждого вызова к одному блоку и восстанавливает его из истории", async () => {
    const write = (id: string, content: string) => call(id, "edit_block", { card_id: 1, block_id: "fears", content });
    const patch = (id: string, before: string, after: string) =>
      patchCall(id, `*** Begin Patch\n*** Update File: cards/1/fears.md\n@@\n-${before}\n+${after}\n*** End Patch`);
    const calls = [write("a", "Rain"), write("b", "Storms"), patch("c", "Storms", "Wind"), patch("d", "Wind", "Snow")];
    const { llm } = fakeLlm(calls.map((tool) => ({ model: "m", content: "", toolCalls: [tool] })));
    const p = params(llm);
    const live: string[] = [];
    await runCoauthorTurn({ ...p, onStep: (s) => {
      if (s.kind === "edit") live.push(`${s.tool}:${s.status}`);
    } });
    const tools = ["edit_block", "edit_block", "apply_patch", "apply_patch"];
    expect(live).toEqual(tools.flatMap((tool) => [`${tool}:running`, `${tool}:done`]));
    const saved = buildFeed(parseCoauthorState(serializeCoauthorState(p.state)));
    const edits = saved.flatMap((item) => item.kind === "steps" ? item.steps.filter((s) => s.kind === "edit") : []);
    expect(edits.map((s) => s.tool)).toEqual(tools);
    expect(edits.map((s) => s.proposalId)).toEqual(["p1", "p2", "p3", "p4"]);
    expect(p.state.proposals.map((v) => v.status)).toEqual(["superseded", "superseded", "superseded", "pending"]);
  });

  it("патч на две карточки — две правки, шаг на каждый блок, остаток бюджета в результате", async () => {
    const { llm, requests } = fakeLlm([
      { content: "", model: "m", toolCalls: [patchCall("p1", both)] },
      { content: "Done.", model: "m" },
    ]);
    const steps: Array<{ id: string; status: string }> = [];
    const p = { ...params(llm, { cards: sisters }), onStep: (s: { id: string; status: string }) => steps.push(s) };
    expect(await runCoauthorTurn(p)).toBe("done");
    expect(p.state.proposals.map((x) => x.content)).toEqual(["- Eyes: grey", "- Eyes: grey too"]);
    expect(steps.map((s) => `${s.id}:${s.status}`)).toEqual([
      "list_cards_auto_2:done", "p1:3:main:running", "p1:4:main:running", "p1:3:main:done", "p1:4:main:done",
    ]);
    expect(steps.slice(-2)).toMatchObject([{ tool: "apply_patch", proposalId: "p1" }, { tool: "apply_patch", proposalId: "p2" }]);
    expect(toolResult(p.state, "p1")).toMatchObject({ ok: true, edits_left: 22, rounds_left: 6 });
    // Результат custom-вызова уходит модели парой custom_tool_call / custom_tool_call_output.
    expect(requests[1]!.input.filter((i) => "type" in i).map((i) => (i as { type: string }).type).slice(-2))
      .toEqual(["custom_tool_call", "custom_tool_call_output"]);
  });

  it("лимит правок: лишняя правка отвечает модели ошибкой, а не пропадает молча", async () => {
    const { llm } = fakeLlm([
      {
        content: "",
        model: "m",
        toolCalls: [
          call("e1", "edit_block", { card_id: 1, block_id: "fears", content: "Storms" }),
          call("e2", "edit_block", { card_id: 1, block_id: "fears", content: "Deep water" }),
        ],
      },
      { content: "One left for later.", model: "m" },
    ]);
    const p = { ...params(llm), limits: { maxRounds: 8, maxEdits: 1, maxQuestions: 2 } };
    await runCoauthorTurn(p);
    expect(toolResult(p.state, "e1")).toMatchObject({ ok: true, edits_left: 0 });
    expect(toolResult(p.state, "e2").error).toBe("block edit limit reached for this user message (1)");
    expect(p.state.proposals).toHaveLength(1);
  });

  it("лимит вопросов: сверх лимита ask_user — ошибка без паузы", async () => {
    const { llm } = fakeLlm([
      { content: "", model: "m", toolCalls: [call("a1", "ask_user", { questions: [{ question: "Tone?" }] })] },
      { content: "ok", model: "m" },
    ]);
    const p = { ...params(llm), limits: { maxRounds: 8, maxEdits: 24, maxQuestions: 1 } };
    // Один вопрос в этом ходе уже был.
    p.state.messages.push(
      { role: "assistant", content: null, toolCalls: [call("a0", "ask_user", { questions: [{ question: "Name?" }] })] },
      { role: "tool", toolCallId: "a0", content: '{"answers":[]}' },
    );
    expect(await runCoauthorTurn(p)).toBe("done");
    const last = p.state.messages.filter((m) => m.role === "tool").at(-1)!;
    expect(JSON.parse(last.content).error).toBe("ask_user limit reached for this user message (1)");
  });

  it("лимит раундов из настроек чата", async () => {
    const loop = Array.from({ length: 5 }, (_, i) => ({ content: "", model: "m", toolCalls: [call(`g${i}`, "get_cards", {})] }));
    const { llm, requests } = fakeLlm(loop);
    await runCoauthorTurn({ ...params(llm), limits: { maxRounds: 3, maxEdits: 24, maxQuestions: 2 } });
    expect(requests).toHaveLength(3);
    expect(requests.at(-1)!.tools).toBeUndefined();
  });
});

describe("runCoauthorTurn — чтение карточек", () => {
  const portrait = [{ ...cards[0]!, images: ["data:image/png;base64,AAA"] }];

  it("в начале хода — синтетический list_cards; продолжение после вопросов его не повторяет", async () => {
    const { llm, requests } = fakeLlm([{ content: "", model: "m", toolCalls: [call("a1", "ask_user", { questions: [{ question: "Tone?" }] })] }]);
    const p = params(llm, { read: false });
    expect(await runCoauthorTurn(p)).toBe("questions");
    const first = requests[0]!.input;
    // У синтетического вызова есть рассуждение: без него DeepSeek в режиме размышлений отвечает 400.
    expect(first.slice(1, 5).map((i) => ("role" in i ? i.role : i.type))).toEqual(["user", "reasoning", "function_call", "function_call_output"]);
    expect(first[3]).toMatchObject({ name: "list_cards" });
    const { resolvePendingQuestions } = await import("./questions.js");
    resolvePendingQuestions(p.state, '{"answers":[]}');
    const resumed = fakeLlm([{ content: "Ok", model: "m" }]);
    await runCoauthorTurn({ ...p, llm: resumed.llm });
    const lists = resumed.requests[0]!.input.filter((i) => "name" in i && i.name === "list_cards");
    expect(lists).toHaveLength(1);
  });

  it("правка непрочитанной карточки — ошибка с подсказкой; прочитанная в том же раунде тоже не в счёт", async () => {
    const { llm } = fakeLlm([
      {
        content: "",
        model: "m",
        toolCalls: [call("g1", "get_card", { card_id: 1 }), call("e1", "edit_block", { card_id: 1, block_id: "fears", content: "Storms" })],
      },
      { content: "", model: "m", toolCalls: [call("e2", "edit_block", { card_id: 1, block_id: "fears", content: "Storms" })] },
      { content: "Ok", model: "m" },
    ]);
    const p = params(llm, { read: false });
    await runCoauthorTurn(p);
    expect(toolResult(p.state, "e1").error).toContain("get_card(1)");
    expect(toolResult(p.state, "e2").ok).toBe(true);
  });

  it("внутри хода запрос раунда — побайтный префикс следующего, картинки — в результате get_card", async () => {
    const { llm, requests } = fakeLlm([
      { content: "", model: "m", toolCalls: [call("g1", "get_card", { card_id: 1 })] },
      { content: "", model: "m", toolCalls: [call("e1", "edit_block", { card_id: 1, block_id: "fears", content: "Storms" })] },
      { content: "Ok", model: "m" },
    ]);
    const p = { ...params(llm, { cards: portrait, read: false }), withImages: true };
    await runCoauthorTurn(p);
    for (let i = 1; i < requests.length; i++) {
      const prev = requests[i - 1]!.input;
      expect(requests[i]!.input.slice(0, prev.length)).toEqual(prev);
    }
    const output = requests[1]!.input.find((i) => "call_id" in i && i.call_id === "g1" && i.type === "function_call_output");
    expect(output).toMatchObject({ output: expect.arrayContaining([{ type: "input_image", image_url: "data:image/png;base64,AAA" }]) });
  });
});
