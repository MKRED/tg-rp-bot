import {
  AUTO_TRANSLATE_SCOPES,
  type AutoTranslateScope,
  MEMORY_PORTION,
  PROMPT_TRANSLATE_ENGINES,
  type PromptTranslateEngine,
  type StorySettings,
  TRANSLATE_SCOPES,
  type TranslateScope,
} from "@tg-rp-bot/shared";
import { Transform } from "class-transformer";
import { IsOptional, IsInt, Min, Max, IsDivisibleBy, ValidateIf } from "class-validator";

/** Значение из допустимого набора или undefined. */
const oneOf =
  (allowed: readonly unknown[]) =>
  ({ value }: { value: unknown }) =>
    allowed.includes(value) ? value : undefined;
const bool = ({ value }: { value: unknown }) => (typeof value === "boolean" ? value : undefined);

export class UpdateStorySettingsDto implements Partial<StorySettings> {
  @Transform(bool)
  @IsOptional()
  translateEnabled?: boolean;

  @Transform(({ value }) => (typeof value === "string" ? value : undefined))
  @IsOptional()
  translateTargetLang?: string;

  @Transform(oneOf(TRANSLATE_SCOPES))
  @IsOptional()
  translateScope?: TranslateScope;

  @Transform(oneOf(AUTO_TRANSLATE_SCOPES))
  @IsOptional()
  autoTranslateScope?: AutoTranslateScope;

  @Transform(oneOf(PROMPT_TRANSLATE_ENGINES))
  @IsOptional()
  translateMethod?: PromptTranslateEngine;

  @Transform(bool)
  @IsOptional()
  compactEnabled?: boolean;

  @Transform(bool)
  @IsOptional()
  compactAutoEnabled?: boolean;

  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(MEMORY_PORTION.min)
  @Max(MEMORY_PORTION.max)
  @IsDivisibleBy(MEMORY_PORTION.step)
  compactPortion?: number;

  @Transform(bool)
  @IsOptional()
  quickRollbackEnabled?: boolean;

  @Transform(bool)
  @IsOptional()
  editEnabled?: boolean;
}
