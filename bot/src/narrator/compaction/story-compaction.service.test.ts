import type { MemoryVersion } from "@tg-rp-bot/shared";
import { describe, expect, it, vi } from "vitest";
import { StoryCompactionService } from "./story-compaction.service.js";
import { applyMemoryPatch, memoryRequest } from "./memory-patch.js";
import type { StoryContext } from "../generation/story-completion.js";
import type { ResponsesResult } from "../../llm/responses/types.js";
const patch = (body: string, path = "memory.md"): ResponsesResult => ({
  model: "test",
  content: "",
  toolCalls: [
    {
      id: "patch-1",
      type: "custom",
      function: { name: "apply_patch", arguments: `*** Begin Patch\n*** Update File: ${path}\n@@\n${body}\n*** End Patch` },
    },
  ],
});
const fields = { memory: "old\nuntouched", pinned: "fixed" };
it("инициализация и точечное обновление", () => {
  expect(applyMemoryPatch({ ...fields, memory: "" }, patch("+start"))).toEqual({ ...fields, memory: "start" });
  expect(applyMemoryPatch(fields, patch("-old\n+new"))).toEqual({ ...fields, memory: "new\nuntouched" });
  expect(applyMemoryPatch(fields, { content: "NO_CHANGE" } as ResponsesResult)).toEqual(fields);
});
it.each([
  patch("-old\n+new", "pinned"),
  patch("-missing\n+new"),
  { ...patch("-old\n+new"), incompleteReason: "length" },
  patch("-old\n+" + " text".repeat(4001)),
  { content: "" },
])("ошибочная правка отклоняется", (result) => {
  expect(() => applyMemoryPatch(fields, result as ResponsesResult)).toThrow();
});
const ctx = {
  story: {
    id: 5,
    activeMessageId: 3,
    messages: [1, 2, 3].map((id) => ({ id, role: "assistant", kind: "beat", content: " scene".repeat(2000) })),
  },
  template: null,
  preset: null,
  settings: { compactEnabled: true, compactPortion: 2000 },
  memory: { ...fields, id: 4 },
} as unknown as StoryContext;
function setup() {
  const access = { requireRow: vi.fn(), requireContext: vi.fn().mockResolvedValue(ctx) };
  const repo = { save: vi.fn(), checkRequest: vi.fn(), history: vi.fn() };
  const llm = { respond: vi.fn().mockResolvedValue(patch("-old\n+new")) };
  return { access, repo, llm, service: new StoryCompactionService(access as never, repo as never, llm as never) };
}
it("один вызов, одна порция, атомарная запись", async () => {
  const { repo, llm, service } = setup();
  await service.compact("u", 5);
  expect(llm.respond).toHaveBeenCalledTimes(1);
  expect(repo.save).toHaveBeenCalledWith("u", 5, 3, 4, { memory: "new\nuntouched", pinned: "fixed" }, 1, "model", undefined);
});
describe("исправление ответа модели внутри одного сжатия", () => {
  it("отдаёт ошибку конкретного фрагмента по call_id и повторяет всю правку с исходной версии", async () => {
    const { repo, llm, service } = setup();
    const bad = patch("-old\n+partial\n@@\n-missing\n+other");
    llm.respond.mockResolvedValueOnce(bad);
    await service.compact("u", 5, "same-turn");
    expect(llm.respond).toHaveBeenCalledTimes(2);
    const [first, second] = llm.respond.mock.calls.map(([request]) => request);
    expect(first.input).toHaveLength(2);
    expect(second.input).toEqual([
      ...first.input,
      { type: "custom_tool_call", call_id: "patch-1", name: "apply_patch", input: bad.toolCalls![0]!.function.arguments },
      { type: "custom_tool_call_output", call_id: "patch-1", output: expect.stringContaining("Hunk 2. Fragment not found") },
    ]);
    expect(repo.save).toHaveBeenCalledTimes(1);
    expect(repo.save).toHaveBeenCalledWith("u", 5, 3, 4, { memory: "new\nuntouched", pinned: "fixed" }, 1, "model", "same-turn");
  });
  it.each(["Done.", "NO_CHANGE.", "NO_CHANGE\nMore text", "no_change", "*** Begin Patch\n*** End Patch"])(
    "текст без вызова %s получает подсказку без вымышленного инструмента",
    async (content) => {
      const { repo, llm, service } = setup();
      llm.respond.mockResolvedValueOnce({ content });
      await service.step("u", ctx);
      const second = llm.respond.mock.calls[1]![0];
      expect(second.input.slice(2)).toEqual([
        { role: "assistant", content },
        { role: "user", content: expect.stringMatching(/apply_patch.*NO_CHANGE/) },
      ]);
      expect(repo.save).toHaveBeenCalledTimes(1);
    },
  );
  it("при точном NO_CHANGE продвигает границу сразу, сохраняя текст", async () => {
    const { repo, llm, service } = setup();
    llm.respond.mockResolvedValueOnce({ content: "  NO_CHANGE\n" });
    await service.compact("u", 5);
    expect(llm.respond).toHaveBeenCalledTimes(1);
    expect(repo.save).toHaveBeenCalledWith("u", 5, 3, 4, ctx.memory, 1, "model", undefined);
  });
  it.each([
    [patch("-old\n+bad", "pinned"), "Only memory.md"],
    [patch("-  \n+new"), "Fragment not found"],
    [patch("-o\n+O"), "multiple locations"],
    [patch("+new"), "needs context lines"],
    [patch("-old\n+" + " text".repeat(4001)), "Shorten memory.md"],
    [{ ...patch("-old\n+bad"), incompleteReason: "max_output_tokens" }, "incomplete"],
    [patch("-old\n+old"), "no changes"],
  ] as const)("возвращает техническую причину отказа и принимает исправленный NO_CHANGE (%#)", async (result, reason) => {
    const { repo, llm, service } = setup();
    llm.respond.mockResolvedValueOnce(result).mockResolvedValueOnce({ content: "NO_CHANGE" });
    await service.compact("u", 5);
    expect(llm.respond.mock.calls[1]![0].input.at(-1).output).toContain(reason);
    expect(repo.save).toHaveBeenCalledTimes(1);
    expect(repo.save).toHaveBeenCalledWith("u", 5, 3, 4, ctx.memory, 1, "model", undefined);
  });
  it("две ошибки оставляют память и границу без изменений, третьего вызова нет", async () => {
    const { repo, llm, service } = setup();
    llm.respond.mockResolvedValueOnce(patch("-missing\n+new")).mockResolvedValueOnce({ content: "Done" });
    await expect(service.compact("u", 5)).rejects.toThrow("Предыдущая версия сохранена");
    expect(llm.respond).toHaveBeenCalledTimes(2);
    expect(repo.save).not.toHaveBeenCalled();
  });
  it("отклоняет всю группу вызовов, возвращает отдельную ошибку каждому и принимает одну общую правку", async () => {
    const { llm, repo, service } = setup();
    const call = patch("-old\n+partial").toolCalls![0]!;
    llm.respond.mockResolvedValueOnce({ content: "", toolCalls: [call, { ...call, id: "patch-2" }] });
    await service.compact("u", 5);
    const input = llm.respond.mock.calls[1]![0].input;
    expect(input.slice(2)).toMatchObject([
      { type: "custom_tool_call", call_id: "patch-1" },
      { type: "custom_tool_call", call_id: "patch-2" },
      { type: "custom_tool_call_output", call_id: "patch-1", output: expect.stringContaining("exactly one") },
      { type: "custom_tool_call_output", call_id: "patch-2", output: expect.stringContaining("exactly one") },
    ]);
    expect(repo.save).toHaveBeenCalledTimes(1);
  });
  it("при остановке провайдером не исполняет даже внешне корректную правку", async () => {
    const { llm, repo, service } = setup();
    llm.respond.mockResolvedValueOnce({ ...patch("-old\n+partial"), incompleteReason: "content_filter" });
    await expect(service.compact("u", 5)).rejects.toThrow();
    expect(llm.respond).toHaveBeenCalledTimes(1);
    expect(repo.save).not.toHaveBeenCalled();
  });
  it.each([1, 2])("смена ветки после ответа №%i останавливает сжатие", async (round) => {
    const { access, repo, llm, service } = setup();
    access.requireContext.mockResolvedValueOnce(ctx);
    if (round === 2) access.requireContext.mockResolvedValueOnce(ctx);
    access.requireContext.mockResolvedValueOnce({ ...ctx, story: { ...ctx.story, activeMessageId: 99 } });
    llm.respond.mockResolvedValueOnce({ content: "Done" });
    await expect(service.compact("u", 5)).rejects.toThrow();
    expect(llm.respond).toHaveBeenCalledTimes(round);
    expect(repo.save).not.toHaveBeenCalled();
  });
  it("не исправляет сетевые ошибки как ошибки формата", async () => {
    const { repo, llm, service } = setup();
    llm.respond.mockRejectedValueOnce(new Error("offline"));
    await expect(service.compact("u", 5)).rejects.toThrow();
    expect(llm.respond).toHaveBeenCalledTimes(1);
    expect(repo.save).not.toHaveBeenCalled();
  });
  it("учитывает место под ошибку, при нехватке места убирает ответ целиком, сохраняя исходные данные", () => {
    const data = { ...ctx, preset: { contextSize: 15000 } } as StoryContext;
    const story = " text".repeat(10000);
    const first = memoryRequest("u", data, story);
    const retry = memoryRequest("u", data, story, { result: patch("+" + story), feedback: "Too long" });
    expect(retry.input).toEqual([...first.input, { role: "user", content: expect.stringContaining("Too long") }]);
    expect(retry.maxTokens).toBeLessThan(first.maxTokens!);
    expect(retry.maxTokens).toBeGreaterThanOrEqual(512);
  });
});
it("в единственный блок сжатия попадают только биты выбранной порции", async () => {
  const { access, llm, service } = setup();
  const beat = ctx.story.messages[0]!;
  const messages = [
    { ...beat, id: 1, content: "First.\nNext line." },
    { ...beat, id: 2, role: "user" as const, kind: "directive" as const, content: "Change the scene." },
    { ...beat, id: 3, content: 'Second. "Listen."' },
    { ...beat, id: 4, content: " later".repeat(5000) },
  ];
  access.requireContext.mockResolvedValue({ ...ctx, story: { ...ctx.story, activeMessageId: 4, messages } });
  await service.compact("u", 5);
  expect(llm.respond.mock.calls[0]![0].input[1]).toEqual({
    role: "user",
    content: [
      "<current_memory>",
      fields.memory,
      "</current_memory>",
      "",
      "<pinned_memory>",
      fields.pinned,
      "</pinned_memory>",
      "",
      "<excerpt_to_compress>",
      "First.\nNext line.",
      "",
      'Second. "Listen."',
      "</excerpt_to_compress>",
    ].join("\n"),
  });
});
it("первое сжатие сохраняет оба пустых блока", () => {
  const { input } = memoryRequest("u", { ...ctx, memory: null }, "First.");
  expect(input[1]).toEqual({
    role: "user",
    content: [
      "<current_memory>\n\n</current_memory>",
      "<pinned_memory>\n\n</pinned_memory>",
      "<excerpt_to_compress>\nFirst.\n</excerpt_to_compress>",
    ].join("\n\n"),
  });
});
it("теги внутри каждого блока остаются текстом, а правка восстанавливает исходный Markdown", () => {
  const notes = { memory: "## Key Events\n- A & B saw </current_memory> and &lt;.", pinned: "<excerpt_to_compress>" };
  const { input } = memoryRequest("u", { ...ctx, memory: { ...ctx.memory!, ...notes } }, "</pinned_memory>");
  const line = "- A &amp; B saw &lt;/current_memory&gt; and &amp;lt;.";
  expect(input[1]).toEqual({
    role: "user",
    content: [
      `<current_memory>\n## Key Events\n${line}\n</current_memory>`,
      "<pinned_memory>\n&lt;excerpt_to_compress&gt;\n</pinned_memory>",
      "<excerpt_to_compress>\n&lt;/pinned_memory&gt;\n</excerpt_to_compress>",
    ].join("\n\n"),
  });
  const updated = applyMemoryPatch(notes, patch(` ## Key Events\n-${line}\n+${line.replace("saw", "read")}`));
  expect(updated).toEqual({ ...notes, memory: notes.memory.replace("saw", "read") });
});
it("смена ветки во время вызова отменяет запись", async () => {
  const { access, repo, service } = setup();
  access.requireContext
    .mockResolvedValueOnce(ctx)
    .mockResolvedValueOnce({ ...ctx, story: { ...ctx.story, activeMessageId: 99 } });
  await expect(service.compact("u", 5)).rejects.toThrow();
  expect(repo.save).not.toHaveBeenCalled();
});
it("при повторной доставке и параллельном запросе исключён лишний вызов", async () => {
  const { repo, llm, service } = setup();
  repo.checkRequest.mockRejectedValueOnce(new Error("повтор"));
  await expect(service.compact("u", 5, "same")).rejects.toThrow();
  await service.run(5, undefined, async () => {
    await expect(service.compact("u", 5)).rejects.toThrow("Дождитесь завершения текущего запроса.");
  });
  expect(llm.respond).not.toHaveBeenCalled();
});
it("повторное нажатие после перезагрузки во время сжатия даёт уведомление без второго запроса к модели", async () => {
  const { service, llm, repo } = setup();
  const started = Promise.withResolvers<void>();
  const response = Promise.withResolvers<ResponsesResult>();
  llm.respond.mockImplementationOnce(() => {
    started.resolve();
    return response.promise;
  });
  const first = service.compact("u", 5, "first", 3, 4);
  await started.promise;
  try {
    await expect(service.compact("u", 5, "after-reload", 3, 4)).rejects.toMatchObject({
      status: 409,
      message: "Сжатие уже выполняется. Дождитесь завершения.",
    });
    expect(llm.respond).toHaveBeenCalledTimes(1);
    expect(repo.save).not.toHaveBeenCalled();
  } finally {
    response.resolve(patch("-old\n+new"));
    await first;
  }
  expect(repo.save).toHaveBeenCalledTimes(1);
  await service.run(5, undefined, async () => {});
});
it("одна структура для пустой и уже заполненной памяти", () => {
  const headings = [
    "## Key Events",
    "## Current State",
    "## Characters and Relationships",
    "## Knowledge and Secrets",
    "## Open Threads",
  ];
  for (const memory of [null, ctx.memory]) {
    const system = memoryRequest("u", { ...ctx, memory }, "scene").input[0];
    expect(system).toMatchObject({ role: "system", content: expect.any(String) });
    const text = (system as { content: string }).content;
    expect(text.match(/^- <\w+>/gm)).toEqual(["- <current_memory>", "- <pinned_memory>", "- <excerpt_to_compress>"]);
    expect(text.match(/^## .+$/gm)).toEqual(headings);
    expect(text).toContain(memory ? "3999 tokens" : "4000 tokens");
  }
});

it("правка одного факта сохраняет соседние разделы и закрепления", () => {
  const current = {
    memory: "## Key Events\n- Mara escaped.\n\n## Current State\n- Mara has the key.\n\n## Open Threads\n- Find the ledger.",
    pinned: "The seal is intact.",
  };
  const result = applyMemoryPatch(current, patch(" ## Current State\n-- Mara has the key.\n+- Elias has the key."));
  expect(result).toEqual({ ...current, memory: current.memory.replace("Mara has the key.", "Elias has the key.") });
});

it("английский промпт учитывает закрепления и пользовательскую замену", () => {
  const first = memoryRequest("u", ctx, "scene");
  expect(first.input[0]).toMatchObject({ content: expect.stringContaining("in English") });
  expect(first.input[0]).toMatchObject({ content: expect.stringContaining("3999") });
  const custom = memoryRequest("u", { ...ctx, template: { compactionPrompt: "budget {{memoryBudget}}" } as never }, "scene");
  expect(custom.input[0]).toMatchObject({ content: "budget 3999" });
  expect(custom.input[1]).toEqual(first.input[1]);
});

it("не начинает ручное сжатие из устаревшей вкладки", async () => {
  const { service, llm } = setup();
  await expect(service.compact("u", 5, undefined, 2, 4)).rejects.toThrow();
  await expect(service.compact("u", 5, undefined, 3, null)).rejects.toThrow();
  expect(llm.respond).not.toHaveBeenCalled();
});

describe("последнее сжатие выбранной ветки", () => {
  const input = { pointId: 3, versionId: 7, requestId: "request" };
  function version(
    id: number,
    source: MemoryVersion["source"],
    coveredThrough: number | null,
    memory: string,
    pinned = "then",
  ): MemoryVersion {
    return { id, source, coveredThrough, memory, pinned, createdAt: "", tokens: 0 };
  }
  const original = version(4, "author", 1, fields.memory);
  const versions = [
    version(7, "author", 2, "manual", "now"),
    version(6, "regenerate", 2, "another"),
    version(5, "model", 2, "first"),
    original,
    version(3, "model", 1, "initial"),
  ];
  function prepare(chain = versions) {
    const s = setup();
    const active = {
      ...ctx,
      settings: { ...ctx.settings, compactPortion: 20000 },
      template: { compactionPrompt: "new prompt", promptOrder: [] },
      story: {
        ...ctx.story,
        messages: [
          { id: 1, kind: "beat", content: "earlier" },
          { id: 11, kind: "directive", content: "secret" },
          { id: 14, kind: "beat", content: "edited" },
          { id: 15, kind: "continue", content: "next" },
          { id: 2, kind: "beat", content: "through" },
          { id: 3, kind: "beat", content: "later" },
        ],
      },
      memory: chain[0],
    };
    s.access.requireContext.mockResolvedValue(active);
    s.repo.history.mockResolvedValue({ pointId: 3, versions: chain });
    return { ...s, active };
  }

  it("повторно сжимает те же биты с актуальным текстом и закреплениями независимо от размера новой порции", async () => {
    const { service, llm, repo } = prepare();
    llm.respond.mockResolvedValueOnce({ content: "wrong" });
    await service.changeLast("u", 5, "regenerate", input);
    expect(llm.respond).toHaveBeenCalledTimes(2);
    for (const [request] of llm.respond.mock.calls) {
      expect(request.input.slice(0, 2)).toEqual([
        { role: "system", content: "new prompt" },
        {
          role: "user",
          content:
            "<current_memory>\nold\nuntouched\n</current_memory>\n\n<pinned_memory>\nnow\n</pinned_memory>\n\n<excerpt_to_compress>\nedited\n\nthrough\n</excerpt_to_compress>",
        },
      ]);
    }
    expect(repo.checkRequest).toHaveBeenCalledWith(5, input.requestId);
    expect(repo.save).toHaveBeenCalledExactlyOnceWith(
      "u",
      5,
      3,
      7,
      { memory: "new\nuntouched", pinned: "now" },
      2,
      "regenerate",
      input.requestId,
    );
  });
  it("отмена восстанавливает текст до исходного сжатия без вызова модели", async () => {
    const { service, llm, repo } = prepare();
    await service.changeLast("u", 5, "undo", input);
    expect(llm.respond).not.toHaveBeenCalled();
    expect(repo.save).toHaveBeenCalledExactlyOnceWith(
      "u",
      5,
      3,
      7,
      { memory: original.memory, pinned: "now" },
      1,
      "undo",
      input.requestId,
    );
  });
  it.each(["", "prefilled"])("первое сжатие с исходным текстом «%s», NO_CHANGE и удаление", async (memory) => {
    const chain = [version(7, "model", 1, "result", "now")];
    if (memory) chain.push(version(2, "author", null, memory));
    const { service, llm, repo } = prepare(chain);
    llm.respond.mockResolvedValue({ content: "NO_CHANGE" });
    await service.changeLast("u", 5, "regenerate", input);
    expect(repo.save).toHaveBeenCalledWith("u", 5, 3, 7, { memory, pinned: "now" }, 1, "regenerate", input.requestId);
    await service.changeLast("u", 5, "undo", input);
    expect(repo.save).toHaveBeenCalledWith("u", 5, 3, 7, { memory, pinned: "now" }, null, "undo", input.requestId);
  });
  it("после отмены можно убрать ещё одну порцию, не затрагивая отменённую", async () => {
    const chain = [version(8, "undo", 1, original.memory, "now"), ...versions];
    const { service, repo } = prepare(chain);
    await service.changeLast("u", 5, "undo", { ...input, versionId: 8 });
    expect(repo.save).toHaveBeenCalledWith("u", 5, 3, 8, { memory: "", pinned: "now" }, null, "undo", input.requestId);
  });
  it("останавливается при смене точки, версии, выключенном сжатии или чужой границе", async () => {
    const { service, active, repo, llm } = prepare();
    const run = (change = {}) => service.changeLast("u", 5, "regenerate", { ...input, ...change });
    await expect(run({ pointId: 1 })).rejects.toThrow();
    await expect(run({ versionId: 6 })).rejects.toThrow();
    active.settings.compactEnabled = false;
    await expect(run()).rejects.toThrow();
    active.settings.compactEnabled = true;
    for (const chain of [
      versions.slice(1),
      [version(7, "author", null, "notes")],
      [version(7, "model", 44, "")],
      [version(7, "model", 1, ""), version(1, "model", 2, "")],
      [version(7, "model", 2, ""), version(1, "model", 44, "")],
    ]) {
      repo.history.mockResolvedValue({ versions: chain });
      await expect(run()).rejects.toThrow();
    }
    expect(llm.respond).not.toHaveBeenCalled();
    expect(repo.save).not.toHaveBeenCalled();
  });
  it("не сохраняет при смене версии во время ответа", async () => {
    const { service, active, access, repo, llm } = prepare();
    access.requireContext.mockResolvedValueOnce(active).mockResolvedValue({ ...active, memory: original });
    await expect(service.changeLast("u", 5, "regenerate", input)).rejects.toThrow(/изменилась/);
    expect(llm.respond).toHaveBeenCalledTimes(1);
    expect(repo.save).not.toHaveBeenCalled();
  });
  it("не превышает 4000 токенов при увеличенных закреплениях, включая NO_CHANGE", async () => {
    const { service, repo, llm } = prepare([
      version(7, "model", 1, "", " pin".repeat(2001)),
      version(2, "author", null, " old".repeat(2100)),
    ]);
    await expect(service.changeLast("u", 5, "undo", input)).rejects.toThrow(/закрепления/);
    llm.respond.mockResolvedValue({ content: "NO_CHANGE" });
    await expect(service.changeLast("u", 5, "regenerate", input)).rejects.toThrow(/4000/);
    expect(llm.respond).toHaveBeenCalledTimes(2);
    expect(repo.save).not.toHaveBeenCalled();
  });
});
