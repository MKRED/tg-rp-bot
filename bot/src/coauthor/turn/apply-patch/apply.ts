import type { PatchHunk } from "./parse.js";

export type ApplyHunksResult =
  | { ok: true; text: string }
  | { ok: false; error: string; index: number; reason: "missing_context" | "not_found" | "ambiguous" };

/** Начало фрагмента для сообщения об ошибке — модели хватает, чтобы понять, о каком ханке речь. */
function excerpt(text: string): string {
  const oneLine = text.replace(/\s+/g, " ").trim();
  return oneLine.length > 80 ? `${oneLine.slice(0, 80)}…` : oneLine;
}

function countOccurrences(text: string, fragment: string): number {
  let count = 0;
  for (let at = text.indexOf(fragment); at !== -1; at = text.indexOf(fragment, at + 1)) count++;
  return count;
}

/**
 * Применяет ханки к тексту блока по порядку. Ханк — это «найти фрагмент, заменить», а не сравнение
 * строк: для блока-абзаца модель пишет в `-` кусок строки («-и зелёные глаза»), и это должно работать.
 * Фрагмент обязан встречаться ровно один раз — иначе непонятно, что менять, и модель получает просьбу
 * добавить контекст. Ханк без `-` и контекста допустим только для пустого блока (это заполнение).
 */
export function applyHunks(text: string, hunks: PatchHunk[]): ApplyHunksResult {
  let current = text.replace(/\r\n?/g, "\n");
  for (const [index, hunk] of hunks.entries()) {
    if (hunk.old === "") {
      if (current.trim() !== "") {
        return {
          ok: false,
          index,
          reason: "missing_context",
          error: "a hunk has only \"+\" lines — add context lines to show where to insert, or rewrite the block with edit_block",
        };
      }
      current = hunk.new;
      continue;
    }
    let found = countOccurrences(current, hunk.old);
    let from = hunk.old;
    let to = hunk.new;
    // Пустую строку indexOf находит даже за концом текста. Искать её в цикле нельзя.
    const trimmed = hunk.old.trim();
    if (found === 0 && trimmed.length > 0 && trimmed !== hunk.old) {
      // Лишние пробелы или переводы строк по краям фрагмента — частая неточность, текст при этом верный.
      from = trimmed;
      to = hunk.new.trim();
      found = countOccurrences(current, from);
    }
    if (found === 0) {
      return {
        ok: false,
        index,
        reason: "not_found",
        error: `fragment not found: "${excerpt(hunk.old)}" — copy the "-" and context lines exactly from the current text (call get_card to see it)`,
      };
    }
    if (found > 1) {
      return {
        ok: false,
        index,
        reason: "ambiguous",
        error: `fragment "${excerpt(hunk.old)}" occurs ${found} times — add context lines to pick one`,
      };
    }
    current = current.replace(from, () => to);
  }
  return { ok: true, text: current };
}
