import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Post, Put, RequestMethod, Sse } from "@nestjs/common";
import { METHOD_METADATA } from "@nestjs/common/constants.js";
import { CurrentUser } from "../auth/current-user.decorator.js";
import { CoauthorTurnService } from "./coauthor-turn.service.js";
import { CoauthorService } from "./coauthor.service.js";
import { CoauthorAnswerDto, CoauthorBlockDto, CoauthorMessageDto, CoauthorReviewDto, CoauthorRewriteDto } from "./dto/coauthor-actions.dto.js";
import { CoauthorChatInputDto } from "./dto/coauthor-chat-input.dto.js";

/** Штатный @Sse на POST: webapp стримит через POST + fetch, тело несёт сообщение или ответы. */
const POST = { [METHOD_METADATA]: RequestMethod.POST };

/**
 * /api/coauthor — чаты «Соавтора». Все действия отвечают полным чатом `{ chat }`: лента, правки и
 * карточки меняются вместе, точечный мерж на клиенте того не стоит. Действия — POST с 200 (ничего не создают).
 * Ход ИИ — SSE-поток: шаги и текст по мере работы, полный чат — в событии done.
 */
@Controller("coauthor")
export class CoauthorController {
  constructor(
    private readonly chats: CoauthorService,
    private readonly turns: CoauthorTurnService,
  ) {}

  @Get()
  async list(@CurrentUser() userId: string) {
    return { chats: await this.chats.list(userId) };
  }

  @Get(":id")
  async get(@CurrentUser() userId: string, @Param("id", ParseIntPipe) id: number) {
    return { chat: await this.chats.get(userId, id) };
  }

  @Post()
  async create(@CurrentUser() userId: string, @Body() input: CoauthorChatInputDto) {
    return { chat: await this.chats.create(userId, input) };
  }

  @Put(":id")
  async update(@CurrentUser() userId: string, @Param("id", ParseIntPipe) id: number, @Body() input: CoauthorChatInputDto) {
    return { chat: await this.chats.update(userId, id, input) };
  }

  @Delete(":id")
  async remove(@CurrentUser() userId: string, @Param("id", ParseIntPipe) id: number) {
    await this.chats.remove(userId, id);
    return { ok: true };
  }

  /** Сообщение пользователя → ход ИИ (десятки секунд). */
  @Sse(":id/messages", POST)
  @HttpCode(200)
  send(@CurrentUser() userId: string, @Param("id", ParseIntPipe) id: number, @Body() body: CoauthorMessageDto) {
    return this.turns.send(userId, id, body.text);
  }

  @Sse(":id/rewrite", POST)
  @HttpCode(200)
  rewrite(@CurrentUser() userId: string, @Param("id", ParseIntPipe) id: number, @Body() input: CoauthorRewriteDto) {
    return this.turns.rewrite(userId, id, input);
  }

  /** Ответ на вопросы ИИ — ход продолжается. */
  @Sse(":id/answer", POST)
  @HttpCode(200)
  answer(@CurrentUser() userId: string, @Param("id", ParseIntPipe) id: number, @Body() body: CoauthorAnswerDto) {
    const { questionSetId, note } = body;
    return this.turns.answer(userId, id, body.skipped
      ? { questionSetId, skipped: true, note }
      : { questionSetId, skipped: false, answers: body.answers ?? [], note });
  }

  @Put(":id/block")
  async editBlock(@CurrentUser() userId: string, @Param("id", ParseIntPipe) id: number, @Body() body: CoauthorBlockDto) {
    return { chat: await this.chats.editBlock(userId, id, body) };
  }

  /** Принять или отклонить правки; ответ — `{ chat, stale }`. */
  @Post(":id/review")
  @HttpCode(200)
  review(@CurrentUser() userId: string, @Param("id", ParseIntPipe) id: number, @Body() body: CoauthorReviewDto) {
    return this.chats.review(userId, id, body);
  }

  /** «Очистить переписку». */
  @Post(":id/clear")
  @HttpCode(200)
  async clear(@CurrentUser() userId: string, @Param("id", ParseIntPipe) id: number) {
    return { chat: await this.chats.clear(userId, id) };
  }
}
