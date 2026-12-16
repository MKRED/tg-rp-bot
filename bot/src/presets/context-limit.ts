import type { GenerationPreset } from "../db/schema.js";

/**
 * Знаменатель полосы загрузки контекста: окно пресета; безграничный контекст, незаданный размер или
 * нет пресета → null (полоса покажет «∞»).
 */
export function contextLimitOf(preset: Pick<GenerationPreset, "contextUnlimited" | "contextSize"> | null | undefined): number | null {
  return preset?.contextUnlimited ? null : (preset?.contextSize ?? null);
}
