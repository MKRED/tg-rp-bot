import { BadRequestException } from "@nestjs/common";
import { DEFAULT_MEMORY_PROMPT, MEMORY_LIMIT, type StoryMemory } from "@tg-rp-bot/shared";
import { parsePatch } from "../../coauthor/turn/apply-patch/parse.js";
import { applyHunks } from "../../coauthor/turn/apply-patch/apply.js";
import type { ResponsesInputItem, ResponsesRequestOptions, ResponsesResult } from "../../llm/responses/types.js";
import { countTokens } from "../../utils/index.js";
import type { StoryContext } from "../generation/story-completion.js";
import { memoryTokens } from "./compactions.repository.js";

const MIN_OUTPUT = 512;
const HUNK_ERRORS = {
  missing_context: "An insertion into nonempty memory needs context lines.",
  not_found: "Fragment not found. Copy removed and context lines exactly from current_memory, including XML escapes.",
  ambiguous: "The fragment matches multiple locations. Include enough neighboring lines to identify one.",
};

/** Наружу отдаём сообщение для автора, в текущий вызов модели — только техническую причину. */
export class MemoryValidationError extends BadRequestException {
  constructor(
    readonly feedback: string,
    message = "Не удалось применить правку памяти. Предыдущая версия сохранена.",
  ) {
    super(message);
  }
}

function inputBlock(tag: string, text: string) {
  // Цитата с закрывающим тегом внутри истории не должна завершать блок.
  const escaped = text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  return `<${tag}>\n${escaped}\n</${tag}>`;
}

// Модель копирует строки из запроса. Снимаем один слой экранирования до поиска в исходном Markdown.
function decodePatchText(text: string) {
  return text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
}

export function validateMemory(fields: StoryMemory) {
  const tokens = memoryTokens(fields);
  if (tokens > MEMORY_LIMIT)
    throw new MemoryValidationError(
      `Memory including pinned notes would use ${tokens} of ${MEMORY_LIMIT} tokens. Shorten memory.md by at least ${tokens - MEMORY_LIMIT} tokens.`,
      `Память занимает ${tokens} токенов. Допустимо ${MEMORY_LIMIT}.`,
    );
  return tokens;
}

export function applyMemoryPatch(fields: StoryMemory, result: ResponsesResult): StoryMemory {
  if (result.incompleteReason === "max_output_tokens" || result.incompleteReason === "length")
    throw new MemoryValidationError("The response was incomplete. Use a shorter, complete patch.");
  if (result.incompleteReason) throw new BadRequestException("Модель не завершила ответ. Предыдущая версия сохранена.");
  if (!result.toolCalls?.length) {
    if (result.content.trim() === "NO_CHANGE") {
      // При повторном сжатии у исходного текста могут быть новые закрепления.
      validateMemory(fields);
      return fields;
    }
    throw new MemoryValidationError(
      "Unexpected text without an apply_patch call. Explanations and plain text patches are invalid.",
    );
  }
  const [call] = result.toolCalls;
  if (result.toolCalls.length !== 1 || call?.type !== "custom" || call.function.name !== "apply_patch")
    throw new MemoryValidationError("Expected exactly one custom apply_patch call. Put all edits in that single patch.");
  const parsed = parsePatch(call.function.arguments);
  if (!parsed.ok)
    throw new MemoryValidationError(
      "Invalid patch format. Use *** Begin Patch, *** Update File: memory.md, @@, changed lines, *** End Patch.",
    );
  if (parsed.sections.some((s) => s.path !== "memory.md"))
    throw new MemoryValidationError("Only memory.md is writable. Use *** Update File: memory.md.");
  const hunks = parsed.sections.flatMap((s) => s.hunks);
  const applied = applyHunks(
    fields.memory,
    hunks.map((hunk) => ({ old: decodePatchText(hunk.old), new: decodePatchText(hunk.new) })),
  );
  if (!applied.ok) throw new MemoryValidationError(`Hunk ${applied.index + 1}. ${HUNK_ERRORS[applied.reason]}`);
  if (!applied.text.trim()) throw new MemoryValidationError("The patch would erase all of memory.md.");
  if (applied.text === fields.memory) throw new MemoryValidationError("The patch made no changes.");
  const next = { memory: applied.text, pinned: fields.pinned };
  validateMemory(next);
  return next;
}

interface Correction {
  result: ResponsesResult;
  feedback: string;
}

/** У каждого custom-вызова должен быть свой результат с тем же call_id. Без вызова отвечаем обычным сообщением. */
function correctionItems({ result, feedback }: Correction, room: number) {
  const output = JSON.stringify({
    error: feedback,
    applied: false,
    retry:
      "Retry against the original current_memory. Call apply_patch once, or return exactly NO_CHANGE if no update is needed.",
  });
  const report: ResponsesInputItem = { role: "user", content: output };
  const calls = result.toolCalls ?? [];
  const items: ResponsesInputItem[] = [];
  if (result.content.trim()) items.push({ role: "assistant", content: result.content });
  if (
    calls.length &&
    calls.every((c) => c.type === "custom" && c.function.name === "apply_patch" && c.id) &&
    new Set(calls.map((c) => c.id)).size === calls.length
  ) {
    for (const c of calls)
      items.push({ type: "custom_tool_call", call_id: c.id, name: c.function.name, input: c.function.arguments });
    for (const c of calls) items.push({ type: "custom_tool_call_output", call_id: c.id, output });
  } else {
    items.push(report);
  }
  // Длинный неудачный ответ можно опустить целиком. Исходную память и порцию не обрезаем.
  const tokens = countTokens(JSON.stringify(items));
  return tokens <= room ? { items, tokens } : { items: [report], tokens: countTokens(JSON.stringify([report])) };
}

export function memoryRequest(
  userId: string,
  ctx: Pick<StoryContext, "template" | "preset"> & { memory: StoryMemory | null },
  excerpt: string,
  correction?: Correction,
): ResponsesRequestOptions {
  const { memory = "", pinned = "" } = ctx.memory ?? {};
  const budget = MEMORY_LIMIT - countTokens(pinned);
  if (budget <= 0) throw new BadRequestException("Закрепления заняли всю память. Освободите место для сжатия.");
  const prompt = (ctx.template?.compactionPrompt?.trim() || DEFAULT_MEMORY_PROMPT).replaceAll("{{memoryBudget}}", String(budget));
  const tools: ResponsesRequestOptions["tools"] = [
    {
      type: "custom",
      name: "apply_patch",
      description:
        "One raw patch: *** Begin Patch, *** Update File: memory.md, @@, lines with space/-/+ prefixes, *** End Patch. Only memory.md is writable. For an empty file use addition-only lines.",
    },
  ];
  const content = [
    inputBlock("current_memory", memory),
    inputBlock("pinned_memory", pinned),
    inputBlock("excerpt_to_compress", excerpt),
  ].join("\n\n");
  const used = countTokens(prompt) + countTokens(content) + countTokens(JSON.stringify(tools)) + 32;
  const limit = ctx.preset?.contextUnlimited ? null : ctx.preset?.contextSize;
  let remaining = (limit ?? Infinity) - used;
  const input: ResponsesInputItem[] = [
    { role: "system", content: prompt },
    { role: "user", content },
  ];
  if (correction) {
    const extra = correctionItems(correction, remaining - MIN_OUTPUT);
    remaining -= extra.tokens;
    input.push(...extra.items);
  }
  const maxTokens = Math.min(8192, remaining);
  if (maxTokens < MIN_OUTPUT)
    throw new BadRequestException("Порция не помещается в запрос обновления памяти. Уменьшите её размер или увеличьте окно.");
  return {
    userId,
    debugLabel: "compact",
    model: ctx.preset?.model ?? undefined,
    requestReasoning: true,
    reasoningEffort: ctx.preset?.reasoningEffort,
    maxTokens,
    tools,
    toolChoice: "auto",
    input,
  };
}
