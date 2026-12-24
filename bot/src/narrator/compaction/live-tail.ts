import type { MemoryVersion, StoryMessage } from "@tg-rp-bot/shared";

/** Текст, заданный вручную до первой порции, ещё не покрывает ни одной сцены. */
export function liveTail(messages: StoryMessage[], memory?: MemoryVersion | null) {
  if (memory?.coveredThrough == null) return messages;
  const index = messages.findIndex((m) => m.id === memory.coveredThrough && m.kind === "beat");
  if (index < 0) throw new Error("Граница памяти отсутствует в активной ветке");
  return messages.slice(index + 1);
}
