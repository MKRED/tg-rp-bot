import { Injectable } from "@nestjs/common";
import type { MemoryEdit } from "@tg-rp-bot/shared";
import { StoryContextService } from "../story-context.service.js";
import { changed, CompactionsRepository } from "./compactions.repository.js";
import { validateMemory } from "./memory-patch.js";

@Injectable()
export class CompactionsService {
  constructor(
    private readonly repo: CompactionsRepository,
    private readonly access: StoryContextService,
  ) {}

  async listActive(userId: string, storyId: number) {
    const { activeMessageId } = await this.access.requireRow(userId, storyId);
    if (!activeMessageId) throw changed();
    return this.repo.history(userId, storyId, activeMessageId);
  }

  async edit(userId: string, storyId: number, edit: MemoryEdit) {
    const { activeMessageId } = await this.access.requireRow(userId, storyId);
    if (activeMessageId !== edit.pointId) throw changed();
    validateMemory(edit);
    const { version } = await this.repo.current(userId, storyId, edit.pointId);
    if ((version?.id ?? null) !== edit.versionId) throw changed();
    return this.repo.save(userId, storyId, edit.pointId, edit.versionId, edit, version?.coveredThrough ?? null, "author");
  }
}
