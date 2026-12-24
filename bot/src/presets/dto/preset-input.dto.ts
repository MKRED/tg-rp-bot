import { applyDecorators } from "@nestjs/common";
import {
  MAX_CONTEXT_SIZE,
  MIN_CONTEXT_SIZE,
  MIN_ANSWER,
  answerLimit,
  REASONING_EFFORTS,
  type PresetInput,
  type ReasoningEffort,
  type SamplingKey,
} from "@tg-rp-bot/shared";
import { Transform } from "class-transformer";
import {
  ValidateBy,
  ValidateIf,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
} from "class-validator";
import { SAMPLING_RANGES } from "../presets.constants.js";

/** Флаг: только литерал true включает его, любое другое значение (или отсутствие) — false, не ошибка. */
function IsFlag(): PropertyDecorator {
  return applyDecorators(
    Transform(({ value }: { value: unknown }) => value === true),
    IsBoolean(),
  );
}

/** Параметр сэмплинга: null/отсутствие — не передавать, иначе число в диапазоне SAMPLING_RANGES. */
function IsSampling(key: SamplingKey): PropertyDecorator {
  const { min, max, integer } = SAMPLING_RANGES[key];
  const message = `Invalid value for ${key}`;
  return applyDecorators(
    IsOptional(),
    IsNumber({ allowNaN: false, allowInfinity: false }, { message }),
    Min(min, { message }),
    ...(max === undefined ? [] : [Max(max, { message })]),
    ...(integer ? [IsInt({ message })] : []),
  );
}

/**
 * Тело POST/PUT /api/presets. Поля и их смысл — контракт PresetInput из @tg-rp-bot/shared;
 * лишние поля отсекает ValidationPipe (whitelist). У каждого поля явный дефолт (null/false):
 * drizzle .set() пропускает undefined, и PUT без поля оставил бы в БД старое значение.
 */
export class PresetInputDto implements PresetInput {
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString({ message: "Name is required" })
  @IsNotEmpty({ message: "Name is required" })
  name!: string;

  /** Id модели DeepSeek; пустая строка/отсутствие — null (модель по умолчанию). */
  @Transform(({ value }) => (typeof value === "string" && value.trim() ? value.trim() : null))
  @IsOptional()
  @IsString({ message: "Invalid model" })
  model: string | null = null;

  @IsFlag()
  contextUnlimited = false;

  @ValidateIf((o: PresetInput) => !o.contextUnlimited || o.contextSize != null)
  @IsInt()
  @Min(MIN_CONTEXT_SIZE)
  @Max(MAX_CONTEXT_SIZE, { message: `Максимальный размер контекста — ${MAX_CONTEXT_SIZE.toLocaleString("ru-RU")} токенов` })
  contextSize: number | null = null;

  @ValidateBy({
    name: "answerBudget",
    validator: {
      validate(value, args) {
        const p = args!.object as PresetInput;
        return Number.isInteger(value) && value >= MIN_ANSWER && value <= answerLimit(p.contextUnlimited ? null : p.contextSize);
      },
      defaultMessage(args) {
        const p = args!.object as PresetInput;
        return `Длина ответа должна быть целым числом от ${MIN_ANSWER} до ${answerLimit(p.contextUnlimited ? null : p.contextSize)}`;
      },
    },
  })
  maxTokens!: number;

  @IsFlag()
  streaming = false;

  @IsSampling("temperature")
  temperature: number | null = null;

  @IsSampling("topP")
  topP: number | null = null;

  @IsFlag()
  requestReasoning = false;

  @IsOptional()
  @IsIn(REASONING_EFFORTS, { message: "Invalid reasoningEffort" })
  reasoningEffort: ReasoningEffort | null = null;
}
