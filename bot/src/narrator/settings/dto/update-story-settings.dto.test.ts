import { describe, expect, it } from "vitest";
import { createValidationPipe } from "../../../common/validation-pipe.js";
import { UpdateStorySettingsDto } from "./update-story-settings.dto.js";

const pipe = createValidationPipe();
async function parse(body: unknown): Promise<object> {
  const dto = (await pipe.transform(body, { type: "body", metatype: UpdateStorySettingsDto })) as object;
  return Object.fromEntries(Object.entries(dto).filter(([, v]) => v !== undefined));
}

const BOOLS = { compactEnabled: true, compactAutoEnabled: false, quickRollbackEnabled: true, editEnabled: false };

export const UPDATE_STORY_SETTINGS_CASES: { body: unknown; out: object }[] = [
  { body: {}, out: {} },
  {
    body: {
      translateEnabled: true,
      translateTargetLang: "en",
      translateScope: "user",
      autoTranslateScope: "all",
      translateMethod: "ai",
    },
    out: {
      translateEnabled: true,
      translateTargetLang: "en",
      translateScope: "user",
      autoTranslateScope: "all",
      translateMethod: "ai",
    },
  },
  { body: { translateScope: "none", autoTranslateScope: "x", translateMethod: "deepl", translateEnabled: 1 }, out: {} },
  { body: BOOLS, out: BOOLS },
  { body: { compactEnabled: "true", editEnabled: null }, out: {} },
  { body: { compactWords: 700, compactFloorTokens: 9400 }, out: {} },
  { body: { extra: 1, compactAutoEnabled: true }, out: { compactAutoEnabled: true } },
];

describe("UpdateStorySettingsDto", () => {
  it.each(Array.from({ length: 19 }, (_, i) => 2000 + i * 1000))("порция %i", async (compactPortion) => {
    expect(await parse({ compactPortion })).toEqual({ compactPortion });
  });
  it.each([0, 1000, 2001, 2500, 20001, "2000", null])("некорректная порция %s", async (compactPortion) => {
    await expect(parse({ compactPortion })).rejects.toThrow();
  });
  it.each(UPDATE_STORY_SETTINGS_CASES)("$body → $out", async ({ body, out }) => {
    expect(await parse(body)).toEqual(out);
  });
});
