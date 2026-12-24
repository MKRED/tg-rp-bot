import type { MemoryVersion, StoryMessage } from "@tg-rp-bot/shared";
import { expect, it } from "vitest";
import { liveTail } from "./live-tail.js";
const path = [1, 3, 8].map((id) => ({ id, kind: "beat" }) as StoryMessage);
const memory = (coveredThrough: number | null) => ({ coveredThrough }) as MemoryVersion;
it("пустая память и предыстория оставляют исходную ветку", () => {
  expect(liveTail(path, null)).toEqual(path);
  expect(liveTail(path, memory(null))).toEqual(path);
});
it("возвращает только оригиналы после границы", () => expect(liveTail(path, memory(3))).toEqual(path.slice(2)));
it("чужая ветка не может скрыть историю", () => expect(() => liveTail(path, memory(2))).toThrow());
