import { expect, it } from "vitest";
import type { MemoryVersion } from "@tg-rp-bot/shared";
import { coverage } from "./MemoryEditor";
it("охват версии использует порядковые номера битов выбранной ветки", () => {
  const beats = new Map([
    [31, 1],
    [69, 2],
    [300, 3],
  ]);
  const version = (coveredThrough: number | null) => ({ coveredThrough }) as MemoryVersion;
  expect(coverage(version(null), beats)).toBe("До первого сжатия");
  expect(coverage(version(31), beats)).toBe("Бит 1");
  expect(coverage(version(300), beats)).toBe("Биты 1–3");
});
