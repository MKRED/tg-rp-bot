import { Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Put } from "@nestjs/common";
import { CurrentUser } from "../auth/current-user.decorator.js";
import { NarratorTemplatesService } from "./narrator-templates.service.js";
import { NarratorTemplateInputDto } from "./dto/narrator-template-input.dto.js";

/** Старый промпт пересказов остаётся только в базе. */
function publicTemplate<T extends { legacyCompactionPrompt: string }>({ legacyCompactionPrompt: _, ...template }: T) {
  return template;
}

/**
 * /api/narrator-templates — CRUD narrator-шаблонов текущего пользователя. Форма ответов (`{ templates }`,
 * `{ template }`, `{ ok: true }`) — контракт webapp, сохранён с Hono-версии.
 */
@Controller("narrator-templates")
export class NarratorTemplatesController {
  constructor(private readonly templates: NarratorTemplatesService) {}

  /** Список (без текстов промптов, с их весом в токенах). */
  @Get()
  async list(@CurrentUser() userId: string) {
    return { templates: await this.templates.list(userId) };
  }

  @Get(":id")
  async get(@CurrentUser() userId: string, @Param("id", ParseIntPipe) id: number) {
    return { template: publicTemplate(await this.templates.get(userId, id)) };
  }

  @Post()
  async create(@CurrentUser() userId: string, @Body() input: NarratorTemplateInputDto) {
    return { template: publicTemplate(await this.templates.create(userId, input)) };
  }

  @Put(":id")
  async update(@CurrentUser() userId: string, @Param("id", ParseIntPipe) id: number, @Body() input: NarratorTemplateInputDto) {
    return { template: publicTemplate(await this.templates.update(userId, id, input)) };
  }

  @Delete(":id")
  async remove(@CurrentUser() userId: string, @Param("id", ParseIntPipe) id: number) {
    await this.templates.remove(userId, id);
    return { ok: true };
  }
}
