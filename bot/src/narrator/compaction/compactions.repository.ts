import { ConflictException, Injectable } from "@nestjs/common";
import type { MemoryState, MemoryVersion, StoryMemory } from "@tg-rp-bot/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import { DatabaseService } from "../../database/database.service.js";
import { schema } from "../../db/index.js";
import { countTokens, decryptField, encryptField } from "../../utils/index.js";
import { UserKeysService } from "../../user-keys/user-keys.service.js";
import type { CompactionAnchors } from "./compacted-ids.js";

const { storyMessages: messages, storyMemory: versions, storyChats: stories } = schema;
type Row = typeof versions.$inferSelect;
export const memoryTokens = ({ memory, pinned }: StoryMemory) => countTokens(memory) + countTokens(pinned);
export const changed = () => new ConflictException("История или память изменилась. Обновите данные.");

function decode(row: Row, key: Buffer): MemoryVersion {
  const fields = { memory: decryptField(row.memory, key), pinned: decryptField(row.pinned, key) };
  return {
    ...fields,
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    source: row.source,
    coveredThrough: row.coveredThrough,
    tokens: memoryTokens(fields),
  };
}

/** Версия привязана к конкретному узлу. Изменение общего предка не затрагивает готовые продолжения. */
@Injectable()
export class CompactionsRepository {
  constructor(
    private readonly database: DatabaseService,
    private readonly keys: UserKeysService,
  ) {}

  async current(userId: string, storyId: number, pointId: number) {
    const [row] = await this.database.db
      .select({ version: versions, enabled: messages.memoryEnabled })
      .from(messages)
      .leftJoin(versions, and(eq(versions.id, messages.memoryVersionId), eq(versions.storyChatId, storyId)))
      .where(and(eq(messages.id, pointId), eq(messages.storyChatId, storyId)));
    if (!row) throw changed();
    return { version: row.version ? decode(row.version, await this.keys.forUser(userId)) : null, enabled: row.enabled };
  }

  async history(userId: string, storyId: number, pointId: number): Promise<MemoryState> {
    // Только предшественники этой версии. Другие продолжения в список не попадают.
    const lineage = sql`(WITH RECURSIVE chain AS (
      SELECT v.id,v.previous_id FROM story_memory_versions v JOIN story_messages m ON m.memory_version_id=v.id
      WHERE m.id=${pointId} AND m.story_chat_id=${storyId} AND v.story_chat_id=${storyId}
      UNION ALL
      SELECT v.id,v.previous_id FROM story_memory_versions v JOIN chain c ON c.previous_id=v.id
      WHERE v.story_chat_id=${storyId}
    ) SELECT id FROM chain)`;
    const rows = await this.database.db
      .select()
      .from(versions)
      .where(inArray(versions.id, lineage))
      .orderBy(sql`${versions.id} desc`);
    const key = await this.keys.forUser(userId);
    return { pointId, versions: rows.map((row) => decode(row, key)) };
  }

  async anchors(storyId: number): Promise<CompactionAnchors[]> {
    const [row] = await this.database.db
      .select({
        to: versions.coveredThrough,
        enabled: schema.storySettings.compactEnabled,
        order: schema.narratorTemplates.promptOrder,
      })
      .from(stories)
      .innerJoin(messages, eq(messages.id, stories.activeMessageId))
      .innerJoin(versions, and(eq(versions.id, messages.memoryVersionId), eq(versions.storyChatId, storyId)))
      .innerJoin(schema.narratorTemplates, eq(schema.narratorTemplates.id, stories.templateId))
      .innerJoin(schema.storySettings, eq(schema.storySettings.storyChatId, stories.id))
      .where(eq(stories.id, storyId));
    return row?.enabled && !row.order.some((item) => item.id === "compact" && !item.enabled) && row.to != null
      ? [{ fromAnchorId: null, toAnchorId: row.to }]
      : [];
  }

  async checkRequest(storyId: number, requestId?: string) {
    if (!requestId) return;
    const rows = await this.database.db.execute(sql`
      SELECT 1 FROM story_memory_versions WHERE story_chat_id=${storyId} AND request_id=${requestId}
      UNION ALL SELECT 1 FROM story_messages WHERE story_chat_id=${storyId} AND request_id=${requestId}`);
    if (rows.length) throw new ConflictException("Этот запрос уже выполнен. Обновите историю.");
  }

  async save(
    userId: string,
    storyId: number,
    pointId: number,
    previousId: number | null,
    fields: StoryMemory,
    coveredThrough: number | null,
    source: Row["source"],
    requestId?: string,
  ): Promise<MemoryVersion> {
    const key = await this.keys.forUser(userId);
    return this.database.db.transaction(async (tx) => {
      const [story] = await tx
        .select({ cursor: stories.activeMessageId })
        .from(stories)
        .where(and(eq(stories.id, storyId), eq(stories.userId, userId)))
        .for("update");
      if (story?.cursor !== pointId) throw changed();
      const [point] = await tx
        .select()
        .from(messages)
        .where(and(eq(messages.storyChatId, storyId), eq(messages.id, pointId)))
        .for("update");
      if (point?.kind !== "beat" || point.memoryVersionId !== previousId) throw changed();
      const [row] = await tx
        .insert(versions)
        .values({
          storyChatId: storyId,
          pointId,
          previousId,
          coveredThrough,
          source,
          requestId,
          memory: encryptField(fields.memory, key),
          pinned: encryptField(fields.pinned, key),
        })
        .returning();
      await tx.update(messages).set({ memoryVersionId: row!.id }).where(eq(messages.id, pointId));
      return decode(row!, key);
    });
  }
}
