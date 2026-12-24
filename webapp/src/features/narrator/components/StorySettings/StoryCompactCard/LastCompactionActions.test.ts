import { describe, expect, it } from "vitest";
import type { MemoryVersion } from "@tg-rp-bot/shared";
import { lastRange } from "./LastCompactionActions";

describe("диапазон последнего сжатия", () => {
  const beats = new Map([
    [31, 1],
    [77, 2],
    [93, 3],
  ]);
  const version = (source: MemoryVersion["source"], coveredThrough: number | null, memory = "story", pinned = "") =>
    ({ source, coveredThrough, memory, pinned }) as MemoryVersion;
  const first = version("model", 31);
  const second = version("model", 93);

  it("использует позиции на выбранном пути и отдельно показывает один бит", () => {
    expect(lastRange([first], beats)).toEqual({ label: "Бит 1", edited: false });
    expect(lastRange([second, first], beats)).toEqual({ label: "Биты 2–3", edited: false });
  });

  it("предупреждает только о замене ручного текста после последней перегенерации", () => {
    const history = [version("regenerate", 93, "new"), version("author", 93, "draft"), second, first];
    expect(lastRange([version("author", 93, "new", "pins"), ...history], beats)?.edited).toBe(false);
    expect(lastRange([version("author", 93, "changed"), ...history], beats)).toEqual({ label: "Биты 2–3", edited: true });
    expect(lastRange([version("undo", 31), ...history], beats)).toEqual({ label: "Бит 1", edited: false });
  });

  it("скрывает действия до первой порции, после отмены всех порций и при разрыве пути", () => {
    expect(lastRange([], beats)).toBeNull();
    expect(lastRange([version("author", null)], beats)).toBeNull();
    expect(lastRange([version("undo", null), first], beats)).toBeNull();
    expect(lastRange([second, version("model", 42)], beats)).toBeNull();
    expect(lastRange([first, second], beats)).toBeNull();
  });

  it("новое сжатие после отмены учитывает изменённую основу даже при том же конце", () => {
    const chain = [second, version("model", 77), version("undo", 31), second, first];
    expect(lastRange(chain, beats)).toEqual({ label: "Бит 3", edited: false });
  });
});
