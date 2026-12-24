import { BadRequestException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../logger.js", () => ({ default: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));

const { createValidationPipe } = await import("../../common/validation-pipe.js");
const { toErrorBody } = await import("../../common/api-exception.filter.js");
const { PresetInputDto } = await import("./preset-input.dto.js");

type Parsed = { input: Record<string, unknown> } | { error: string };

/** Прогон тела через тот же ValidationPipe и тот же формат ошибки, что и в приложении. */
async function viaDto(body: unknown): Promise<Parsed> {
  try {
    const dto = await createValidationPipe().transform(body, { type: "body", metatype: PresetInputDto });
    return { input: { ...dto } };
  } catch (err) {
    if (!(err instanceof BadRequestException)) throw err;
    return toErrorBody(err.getResponse()) as { error: string };
  }
}

// Явные null/false у всех полей: drizzle .set() пропускает undefined, и PUT без поля оставил бы
// старое значение в БД — поэтому «нет поля» обязано превращаться в null/false, а не в undefined.
const defaults = {
  model: null,
  contextUnlimited: false,
  contextSize: 32000,
  maxTokens: 2048,
  streaming: false,
  temperature: null,
  topP: null,
  requestReasoning: false,
  reasoningEffort: null,
};

// Характеризация: ожидания сняты с прежнего ручного парсера Hono-версии (parsePresetInput).
// В каждом ошибочном случае ровно одно плохое поле — «первая ошибка» и «склейка» совпадают.
const cases: { title: string; body: unknown; expected: Record<string, unknown> | string }[] = [
  { title: "минимальное тело — дефолты", body: { name: "P" }, expected: { name: "P", ...defaults } },
  { title: "имя обрезается", body: { name: "  Быстрый  " }, expected: { name: "Быстрый" } },
  { title: "пустое имя", body: { name: "  " }, expected: "Name is required" },
  { title: "имени нет", body: {}, expected: "Name is required" },
  { title: "имя не строка", body: { name: 5 }, expected: "Name is required" },
  {
    title: "булевы true",
    body: { name: "P", contextUnlimited: true, streaming: true, requestReasoning: true },
    expected: { contextUnlimited: true, streaming: true, requestReasoning: true },
  },
  {
    title: "булевы: не-true → false",
    body: { name: "P", contextUnlimited: "true", streaming: 1, requestReasoning: null },
    expected: { contextUnlimited: false, streaming: false, requestReasoning: false },
  },
  {
    title: "лимиты токенов",
    body: { name: "P", contextSize: 32000, maxTokens: 256 },
    expected: { contextSize: 32000, maxTokens: 256 },
  },
  {
    title: "окно отключено",
    body: { name: "P", contextUnlimited: true, contextSize: null, maxTokens: 16384 },
    expected: { contextSize: null, maxTokens: 16384 },
  },
  {
    title: "сэмплинг на границах",
    body: {
      name: "P",
      temperature: 2,
      topP: 0,
    },
    expected: {
      temperature: 2,
      topP: 0,
    },
  },
  { title: "сэмплинг null", body: { name: "P", temperature: null }, expected: { temperature: null } },
  { title: "temperature > 2", body: { name: "P", temperature: 2.01 }, expected: "Invalid value for temperature" },
  { title: "temperature < 0", body: { name: "P", temperature: -0.1 }, expected: "Invalid value for temperature" },
  { title: "topP > 1", body: { name: "P", topP: 1.1 }, expected: "Invalid value for topP" },
  { title: "сэмплинг строкой", body: { name: "P", temperature: "1" }, expected: "Invalid value for temperature" },
  { title: "reasoningEffort из списка", body: { name: "P", reasoningEffort: "max" }, expected: { reasoningEffort: "max" } },
  {
    title: "reasoningEffort прежнего набора",
    body: { name: "P", reasoningEffort: "xhigh" },
    expected: "Invalid reasoningEffort",
  },
  { title: "модель обрезается", body: { name: "P", model: "  deepseek-v4-pro " }, expected: { model: "deepseek-v4-pro" } },
  { title: "пустая модель → null", body: { name: "P", model: "  " }, expected: { model: null } },
  { title: "модель не строка → null", body: { name: "P", model: 5 }, expected: { model: null } },
  { title: "reasoningEffort null", body: { name: "P", reasoningEffort: null }, expected: { reasoningEffort: null } },
  { title: "reasoningEffort неизвестный", body: { name: "P", reasoningEffort: "huge" }, expected: "Invalid reasoningEffort" },
  { title: "reasoningEffort не строка", body: { name: "P", reasoningEffort: 3 }, expected: "Invalid reasoningEffort" },
];

describe("PresetInputDto + ValidationPipe", () => {
  it.each(cases)("$title", async ({ body, expected }) => {
    const result = await viaDto({ contextSize: 32000, maxTokens: 2048, ...(body as object) });
    if (typeof expected === "string") {
      expect(result).toEqual({ error: expected });
    } else {
      expect(result).toHaveProperty("input");
      expect((result as { input: Record<string, unknown> }).input).toMatchObject(expected);
    }
  });

  it("минимальное тело — ровно поля контракта, без undefined", async () => {
    const result = await viaDto({ contextSize: 32000, maxTokens: 2048, name: "P" });
    expect(result).toStrictEqual({ input: { name: "P", ...defaults } });
  });

  it.each([null, undefined, 14999, 15000.5, "15000", 10_000_001, 10_000_000_000_000])(
    "окно %s отклоняется",
    async (contextSize) => {
      expect(await viaDto({ name: "P", contextSize, maxTokens: 256 })).toHaveProperty("error");
    },
  );
  it.each([null, undefined, -1, 255, 256.5, 3751, 16385])("ответ %s отклоняется", async (maxTokens) => {
    expect(await viaDto({ name: "P", contextSize: 15000, maxTokens })).toHaveProperty("error");
  });
  it.each([
    [15000, 3750],
    [80000, 16384],
    [10_000_000, 16384],
    [15000, 256],
  ])("окно %i и ответ %i", async (contextSize, maxTokens) => {
    expect(await viaDto({ name: "P", contextSize, maxTokens })).toHaveProperty("input");
  });
  it("лишние поля отсекаются", async () => {
    const result = await viaDto({ contextSize: 32000, maxTokens: 2048, name: "P", userId: 1, id: 5, extra: "x" });
    expect(result).toStrictEqual({ input: { name: "P", ...defaults } });
  });
});
