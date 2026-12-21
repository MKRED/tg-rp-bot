import type { CoauthorFeedItem, CoauthorStep } from "@tg-rp-bot/shared";
import { ASK_USER_DECLINED_ANSWER, parseAskUserArguments } from "../../cards/generation/ask-user-tool.js";
import type { CoauthorState } from "./state.js";
import { callSteps } from "./steps.js";
import { ASK_USER_TOOL_NAME } from "./tools.js";

function parseJson(raw: string | undefined): Record<string, unknown> | undefined {
  if (!raw) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** Лента в порядке показа. Группируем только соседние шаги, не перенося их через текст и вопросы. */
export function buildFeed(state: CoauthorState): CoauthorFeedItem[] {
  const feed: CoauthorFeedItem[] = [];
  const pushText = (text: string) => {
    if (!text) return;
    const last = feed.at(-1);
    if (last?.kind === "assistant") last.text += text;
    else feed.push({ kind: "assistant", text });
  };
  const pushStep = (step: CoauthorStep) => {
    const last = feed.at(-1);
    if (last?.kind === "steps") last.steps.push(step);
    else feed.push({ kind: "steps", steps: [step] });
  };

  for (let i = 0; i < state.messages.length; i++) {
    const m = state.messages[i]!;
    if (m.role === "user") {
      feed.push({ kind: "user", text: m.content });
      continue;
    }
    if (m.role !== "assistant") continue;
    if (!("toolCalls" in m)) {
      pushText(m.content);
      continue;
    }

    // Идентификаторы вызовов могут повторяться в разных раундах. Берём только результаты этого раунда.
    const pending = i === state.messages.length - 1 ? state.pending : undefined;
    const results = new Map(Object.entries(pending?.results ?? {}));
    for (let j = i + 1; j < state.messages.length; j++) {
      const result = state.messages[j]!;
      if (result.role !== "tool") break;
      results.set(result.toolCallId, result.content);
    }

    const steps = new Map<string, CoauthorStep>();
    for (const call of m.toolCalls) {
      const raw = { id: call.id, name: call.function.name, arguments: call.function.arguments };
      for (const step of callSteps(raw, results.get(call.id) ?? "{}")) {
        if (step.status === "done") steps.set(step.id, step);
      }
    }

    // Обычно текст раунда предшествует вызовам. Если шаг был виден посреди текста, оставляем его там.
    const text = m.content ?? "";
    let start = 0;
    for (const { id, offset } of m.stepOffsets ?? []) {
      const step = steps.get(id);
      if (!step) continue;
      pushText(text.slice(start, offset));
      start = offset;
      pushStep(step);
      steps.delete(id);
    }
    pushText(text.slice(start));
    for (const step of steps.values()) pushStep(step);

    // Карусель появляется после выполнения остальных инструментов раунда.
    for (const call of m.toolCalls) {
      if (call.function.name !== ASK_USER_TOOL_NAME) continue;
      if (pending?.toolCallId === call.id) {
        feed.push({ kind: "questions", questionSetId: pending.questionSetId, questions: pending.questions, answers: null });
        continue;
      }
      const questions = parseAskUserArguments(call.function.arguments);
      const result = parseJson(results.get(call.id));
      if (!questions || !Array.isArray(result?.answers)) continue;
      const answers = (result.answers as Array<{ answer?: unknown }>).map((a) =>
        typeof a.answer === "string" && a.answer !== ASK_USER_DECLINED_ANSWER ? a.answer : "",
      );
      feed.push({ kind: "questions", questions, answers, ...(result.skipped === true && { skipped: true }) });
    }
  }
  return feed;
}
