import type { AdvanceStoryRequest } from "@tg-rp-bot/shared";
import { Transform } from "class-transformer";
import { IsString, IsInt, IsOptional, IsUUID } from "class-validator";

/**
 * Тело POST /api/stories/:id/advance. Не строка, пусто или тела нет — «Дальше»
 * (continue), иначе — режиссёрская директива (после trim).
 */
export class AdvanceStoryDto implements AdvanceStoryRequest {
  @IsOptional() @IsInt() pointId?: number;
  @IsOptional() @IsUUID() requestId?: string;

  @Transform(({ value }) => (typeof value === "string" ? value.trim() : ""))
  @IsString()
  directive: string = "";
}
