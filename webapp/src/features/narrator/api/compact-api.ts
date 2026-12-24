import type {
  CompactionAction,
  LastCompactionInput,
  MemoryState,
  MemoryEdit,
  StoryMemory,
  MemoryVersion,
} from "@tg-rp-bot/shared";
import { apiFetch } from "../../../shared/api/client";

export const memoryApi = {
  load: (id: number) => apiFetch<MemoryState>(`/stories/${id}/memory`),
  count: async (id: number, fields: StoryMemory) =>
    (await apiFetch<{ tokens: number }>(`/stories/${id}/memory/count`, { method: "POST", body: JSON.stringify(fields) })).tokens,
  save: (id: number, edit: MemoryEdit) =>
    apiFetch<MemoryVersion>(`/stories/${id}/memory`, { method: "PUT", body: JSON.stringify(edit) }),
  changeLast: (id: number, action: CompactionAction, pointId: number, versionId: number) =>
    apiFetch<MemoryVersion>(`/stories/${id}/compact/${action}`, {
      method: "POST",
      body: JSON.stringify({ pointId, versionId, requestId: crypto.randomUUID() } satisfies LastCompactionInput),
    }),
  compact: (id: number, pointId: number, versionId: number | null) =>
    apiFetch<MemoryVersion>(`/stories/${id}/compact`, {
      method: "POST",
      body: JSON.stringify({ pointId, versionId, requestId: crypto.randomUUID() }),
    }),
};
