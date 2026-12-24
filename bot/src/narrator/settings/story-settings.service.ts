import { Injectable } from "@nestjs/common";
import type { StorySettings } from "@tg-rp-bot/shared";
import { StoryContextService } from "../story-context.service.js";
import { StorySettingsRepository } from "./story-settings.repository.js";

/** Настройки истории: перевод, сжатие, кнопки тулбара сообщения. */
@Injectable()
export class StorySettingsService {
  constructor(
    private readonly settings: StorySettingsRepository,
    private readonly access: StoryContextService,
  ) {}

  async get(userId: string, storyId: number): Promise<StorySettings> {
    await this.access.requireRow(userId, storyId);
    return this.settings.get(storyId);
  }

  async update(userId: string, storyId: number, input: Partial<StorySettings>): Promise<StorySettings> {
    await this.access.requireRow(userId, storyId);
    const patch = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) as Partial<StorySettings>;
    if (Object.keys(patch).length === 0) return this.settings.get(storyId);
    return this.settings.upsert(storyId, patch);
  }
}
