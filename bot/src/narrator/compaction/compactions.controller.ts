import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post, Put } from "@nestjs/common";
import { IsInt, IsOptional, IsString, IsUUID, Min, ValidateIf } from "class-validator";
import type { LastCompactionInput } from "@tg-rp-bot/shared";
import { CurrentUser } from "../../auth/current-user.decorator.js";
import { StoryContextService } from "../story-context.service.js";
import { memoryTokens } from "./compactions.repository.js";
import { CompactionsService } from "./compactions.service.js";
import { StoryCompactionService } from "./story-compaction.service.js";

class MemoryTextDto {
  @IsString() memory!: string;
  @IsString() pinned!: string;
}
class EditMemoryDto extends MemoryTextDto {
  @IsInt() pointId!: number;
  @ValidateIf((_, v) => v !== null) @IsInt() versionId!: number | null;
}
class CompactDto {
  @IsOptional() @IsInt() pointId?: number;
  @ValidateIf((_, v) => v != null) @IsInt() versionId?: number | null;
  @IsOptional() @IsUUID() requestId?: string;
}

class LastCompactionDto implements LastCompactionInput {
  @IsInt() @Min(1) pointId!: number;
  @IsInt() @Min(1) versionId!: number;
  @IsUUID() requestId!: string;
}

@Controller("stories/:id")
export class CompactionsController {
  constructor(
    private readonly versions: CompactionsService,
    private readonly compaction: StoryCompactionService,
    private readonly access: StoryContextService,
  ) {}

  @Post("compact")
  @HttpCode(200)
  compact(@CurrentUser() userId: string, @Param("id", ParseIntPipe) id: number, @Body() input: CompactDto) {
    return this.compaction.compact(userId, id, input.requestId, input.pointId, input.versionId);
  }

  @Post("compact/regenerate")
  @HttpCode(200)
  regenerate(@CurrentUser() userId: string, @Param("id", ParseIntPipe) id: number, @Body() input: LastCompactionDto) {
    return this.compaction.changeLast(userId, id, "regenerate", input);
  }

  @Post("compact/undo")
  @HttpCode(200)
  undo(@CurrentUser() userId: string, @Param("id", ParseIntPipe) id: number, @Body() input: LastCompactionDto) {
    return this.compaction.changeLast(userId, id, "undo", input);
  }

  @Get("memory")
  list(@CurrentUser() userId: string, @Param("id", ParseIntPipe) id: number) {
    return this.versions.listActive(userId, id);
  }

  @Post("memory/count")
  @HttpCode(200)
  async count(@CurrentUser() userId: string, @Param("id", ParseIntPipe) id: number, @Body() fields: MemoryTextDto) {
    await this.access.requireRow(userId, id);
    return { tokens: memoryTokens(fields) };
  }

  @Put("memory")
  edit(@CurrentUser() userId: string, @Param("id", ParseIntPipe) id: number, @Body() input: EditMemoryDto) {
    return this.versions.edit(userId, id, input);
  }
}
