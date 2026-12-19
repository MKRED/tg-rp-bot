import type { CoauthorLiveItem, CoauthorStep } from "./coauthor.js";

/** Одинаковый порядок для клиента с потоком и для страницы, которая опрашивает сервер. */
export function appendLiveText(items: CoauthorLiveItem[], text: string): CoauthorLiveItem[] {
  const last = items.at(-1);
  if (last?.kind === "assistant") return [...items.slice(0, -1), { kind: "assistant", text: last.text + text }];
  return [...items, { kind: "assistant", text }];
}

/** Завершение заменяет только начатый шаг. Идентификатор вызова может повториться в следующем раунде. */
export function upsertLiveStep(items: CoauthorLiveItem[], step: CoauthorStep): CoauthorLiveItem[] {
  for (let i = items.length - 1; i >= 0; i--) {
    const group = items[i]!;
    if (group.kind !== "steps") continue;
    const index = group.steps.findIndex((s) => s.id === step.id && s.status === "running");
    if (index < 0) continue;
    const steps = group.steps.slice();
    if (step.status === "failed") steps.splice(index, 1);
    else steps[index] = step;
    const next = items.slice();
    if (steps.length) next[i] = { kind: "steps", steps };
    else next.splice(i, 1);
    return next;
  }
  if (step.status === "failed") return items;
  const last = items.at(-1);
  if (last?.kind === "steps") return [...items.slice(0, -1), { kind: "steps", steps: [...last.steps, step] }];
  return [...items, { kind: "steps", steps: [step] }];
}

/** При повторе запроса удаляем текст и незавершённые шаги только текущей попытки. */
export function resetLiveAttempt(items: CoauthorLiveItem[]): CoauthorLiveItem[] {
  const last = items.findLastIndex((item) => item.kind === "steps" && item.steps.some((s) => s.status === "done"));
  const group = items[last];
  if (group?.kind !== "steps") return [];
  return [...items.slice(0, last), { kind: "steps", steps: group.steps.filter((s) => s.status === "done") }];
}
