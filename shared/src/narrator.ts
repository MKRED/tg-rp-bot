import type { AutoTranslateScope, MessageRole, TranslateScope } from "./rp-chat.js";
import type { PromptTranslateEngine } from "./settings.js";

/** Размер страницы списка историй по умолчанию и потолок (сервер приводит pageSize к 1..MAX). */
export const DEFAULT_STORIES_PAGE_SIZE = 20;
export const MAX_STORIES_PAGE_SIZE = 50;

/** Сервер обрезает название истории до этой длины (не 400). Премиза не обрезается. */
export const MAX_STORY_TITLE_LENGTH = 100;

export const MEMORY_LIMIT = 4000;
export const MEMORY_PORTION = { min: 2000, max: 20000, step: 1000, initial: 10000 } as const;
export interface StoryMemory {
  memory: string;
  pinned: string;
}
export type CompactionAction = "regenerate" | "undo";
export interface LastCompactionInput {
  pointId: number;
  versionId: number;
  requestId: string;
}
export interface MemoryVersion extends StoryMemory {
  id: number;
  createdAt: string;
  source: "author" | "model" | CompactionAction;
  tokens: number;
  coveredThrough: number | null;
}
export interface MemoryState {
  pointId: number;
  versions: MemoryVersion[];
}
export interface MemoryEdit extends StoryMemory {
  pointId: number;
  versionId: number | null;
}

/** Версии идут от текущей к ранним. Граница сдвигается вперёд лишь у первоначального сжатия. */
export function lastCompaction(versions: readonly MemoryVersion[]) {
  const current = versions[0];
  const through = current?.coveredThrough;
  if (!current || through == null) return null;
  const index = versions.findIndex((v) => v.coveredThrough === through && v.source === "model");
  if (index < 0) return null;
  const base = versions[index + 1] ?? null;
  const latest = versions.find((v) => v.coveredThrough === through && (v.source === "model" || v.source === "regenerate"))!;
  return { through, base, edited: current.memory !== latest.memory };
}

/** beat — бит рассказчика; continue — «Дальше» (маркер); directive — режиссёрская директива. */
export const STORY_MESSAGE_KINDS = ["beat", "continue", "directive"] as const;
export type StoryMessageKind = (typeof STORY_MESSAGE_KINDS)[number];

/** Дескриптор аватара в стеке (AvatarStack) — источник записи книги знаний. */
export interface StoryAvatarRef {
  type: "character" | "persona";
  id: number;
  name: string;
  hasImage: boolean;
}

export interface StoryListItem {
  id: number;
  title: string | null;
  bookName: string;
  lastMessage: string | null;
  lastMessageAt: string | null;
  messageCount: number;
  createdAt: string;
  /** Топ-3 (сортировка книги) дескрипторов аватаров — для AvatarStack в списке. */
  avatars: StoryAvatarRef[];
}

/** Ответ GET /api/stories. */
export interface StoryListResponse {
  items: StoryListItem[];
  total: number;
  page: number;
  pageSize: number;
}

/** Сообщение активного пути истории с информацией о сиблингах (для стрелок ← → в UI). */
export interface StoryMessage {
  id: number;
  parentId: number | null;
  role: MessageRole;
  kind: StoryMessageKind;
  content: string;
  /** Кэш переводов { lang: text }; null — переводов нет. */
  translations: Record<string, string> | null;
  createdAt: string;
  siblingIndex: number;
  siblingCount: number;
  siblings: number[];
}

export interface StoryDetail {
  id: number;
  title: string | null;
  /** Топ-5 (сортировка книги) дескрипторов аватаров — для AvatarStack в шапке. */
  book: { id: number; name: string; avatars: StoryAvatarRef[] };
  template: { id: number; name: string } | null;
  preset: { id: number; name: string } | null;
  premise: string;
  activeMessageId: number | null;
  messages: StoryMessage[];
}

/** Узел дерева истории для графа веток (плоский массив + флаг активного пути). */
export interface StoryTreeNode {
  id: number;
  parentId: number | null;
  role: MessageRole;
  kind: StoryMessageKind;
  content: string;
  isOnActivePath: boolean;
  /** Сообщение покрыто долгосрочной памятью активной ветки. */
  isCompacted: boolean;
  createdAt: string;
}

/** Настройки истории (перевод + сжатие) — зеркало ChatSettings под narrator. */
export interface StorySettings {
  translateEnabled: boolean;
  translateTargetLang: string;
  /** На каких ходах показывать кнопку: all — все, assistant — биты ИИ, user — директивы. */
  translateScope: TranslateScope;
  autoTranslateScope: AutoTranslateScope;
  /** Метод перевода закэшированных сообщений (кнопка Globe): Google Translate либо ИИ. */
  translateMethod: PromptTranslateEngine;
  /** Сжатие истории (compact). */
  compactEnabled: boolean;
  compactAutoEnabled: boolean;
  compactPortion: number;
  /** Кнопка «откат к этому биту» в тулбаре сообщения (на всех битах ИИ, кроме последнего). */
  quickRollbackEnabled: boolean;
  /** Кнопка редактирования текста бита в тулбаре сообщения (правка на месте, без перегенерации). */
  editEnabled: boolean;
}

export type CompactUnavailableReason = "template_off";

/** Статистика истории (токены) для экрана настроек — зеркало ChatStats без impersonate-вариантов. */
export interface StoryStats {
  tokensTotal: number;
  tokensActiveBranch: number;
  tokensPrompt: number;
  tokensLive: number;
  tokensMemory: number;
  responseReserve: number;
  compactReady: boolean;
  /** Лимит контекста из пресета; null — безграничный или не задан. */
  contextLimit: number | null;
  /** Доступно ли ручное сжатие в этом шаблоне. */
  compactAvailable: boolean;
  /** Причина недоступности; null — доступно. */
  compactReason: CompactUnavailableReason | null;
  /** Включён ли компонент `compact` в шаблоне истории. */
  templateCompactEnabled: boolean;
}

/** Тело POST /api/stories. Книга, шаблон, пресет и стартовый бит обязательны. */
export interface CreateStoryRequest {
  bookId: number;
  templateId: number;
  presetId: number;
  openingBeat: string;
  premise: string;
}

/** Ответ сервера при создании истории (внутри `{ story }`). */
export interface StoryCreated {
  id: number;
}

/**
 * Тело PATCH /api/stories/:id. Webapp шлёт поля отдельными запросами; если пришли оба — применяется
 * только title. Ответ — `{ title }` либо `{ premise }`.
 */
export interface UpdateStoryRequest {
  title?: string;
  premise?: string;
}

/** Тело POST .../advance: непустая директива — режиссёрский ход, пусто/нет — «Дальше». */
export interface AdvanceStoryRequest {
  directive?: string;
  pointId?: number;
  requestId?: string;
}

/** Тело POST .../messages/:msgId/edit — правка текста бита на месте (без генерации). */
export interface EditStoryBeatRequest {
  content: string;
}

/** Ответ правки бита: новый текст и кэш переводов (сбрасывается — относился к старому тексту). */
export interface EditStoryBeatResponse {
  content: string;
  translations: Record<string, string> | null;
}
