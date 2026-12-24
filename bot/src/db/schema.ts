import { sql } from "drizzle-orm";
import {
  bigint,
  index,
  boolean,
  integer,
  jsonb,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type {
  CanvasResolution,
  AutoTranslateScope,
  MemoryVersion,
  PromptTranslateEngine,
  ReasoningEffort,
  TranslateScope,
  TranslationReasoningLevel,
} from "@tg-rp-bot/shared";
import type { CardCategory, CardField, PromptOrderItem, StoryPromptOrderItem } from "./schema.types.js";

// Типы компонентов промптов живут в schema.types.ts; реэкспорт сохраняет прежнюю точку
// импорта `db/schema.js` для пресетов, narrator-шаблонов и билдеров промптов.
export type {
  AskUserAnswer,
  AskUserQuestion,
  CardCategory,
  PromptComponentId,
  PromptOrderItem,
  StoryPromptComponentId,
  StoryPromptOrderItem,
} from "./schema.types.js";

/**
 * Пользователи. id — собственный UUID, не связанный со способом входа: Telegram у пользователя
 * необязателен (telegram_id заполнен, только если он привязан).
 *
 * dataKey — случайный ключ шифрования данных пользователя, зашифрованный мастер-ключом
 * (generateDataKey/unwrapDataKey в utils/crypto.ts). Все per-user зашифрованные поля других таблиц
 * шифруются им, поэтому строку нельзя пересоздать: новый ключ сделает данные нечитаемыми.
 */
export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  telegramId: bigint("telegram_id", { mode: "number" }).unique(),
  dataKey: text("data_key").notNull(),
  // Вход по логину и паролю (браузер). Логин хранится в нижнем регистре; пароль — хэш scrypt
  // (auth/password/password.ts), не шифротекст: расшифровать его нельзя, только сверить.
  login: text("login").unique(),
  passwordHash: text("password_hash"),
  username: text("username"),
  firstName: text("first_name"),
  lastName: text("last_name"),
  languageCode: text("language_code"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;

/**
 * Сессии входа по логину (браузер, httpOnly-cookie). В БД — только SHA-256 токена: утечка таблицы не
 * даёт войти. expiresAt продлевается при использовании (скользящий срок), строка удаляется при
 * выходе и по истечении.
 */
export const userSessions = pgTable("user_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  userAgent: text("user_agent"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

/**
 * Пользовательские настройки (одна строка на пользователя). Заведено под отладку LLM-перехвата,
 * но намеренно сделано общей таблицей настроек — сюда добавляются будущие per-user предпочтения
 * без новой таблицы под каждое поле.
 *
 * llmDebugEnabled — писать ли RAW-лог запросов к LLM (тумблер на экране отладки). Дефолт true —
 *   осознанный выбор: перехват это escape-hatch, экран не должен быть пустым на момент бага
 *   (записи живут только в памяти процесса, на диск/в БД не пишутся, см. llm/debug/debugCapture.ts).
 * llmDebugMaxRequests — сколько последних запросов держать в кольце перехвата.
 * llmDebugHeadMessages / llmDebugTailMessages — сколько сообщений messages[] показывать с краёв
 *   (усечение середины — только на клиенте). В БД, а не в localStorage, чтобы значения были
 *   одинаковыми на всех устройствах пользователя.
 */
export const userSettings = pgTable("user_settings", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  llmDebugEnabled: boolean("llm_debug_enabled").notNull().default(true),
  llmDebugMaxRequests: integer("llm_debug_max_requests").notNull().default(30),
  llmDebugHeadMessages: integer("llm_debug_head_messages").notNull().default(3),
  llmDebugTailMessages: integer("llm_debug_tail_messages").notNull().default(5),
  // Персональный ключ DeepSeek (BYOK — общего ключа из env больше нет). Зашифрован encryptField
  // (см. utils/crypto.ts), NULL = ключ не задан → генерация падает с MissingApiKeyError.
  deepseekApiKey: text("deepseek_api_key"),
  // Максимум раундов tool-calling (запрос модели → web_search → результат) подряд за одну
  // генерацию с включённым веб-поиском (см. web-search/searchSettings.ts). Жёсткий серверный лимит:
  // после его достижения модель получает финальный раунд без инструмента tools и обязана
  // ответить тем, что успела найти, а не просьбой к пользователю.
  webSearchMaxRounds: integer("web_search_max_rounds").notNull().default(4),
  // Настройки режима перевода в PromptEditorOverlay (полноэкранный редактор промпт-полей —
  // персонажи/персоны/карточки/пресеты/шаблоны). НЕ путать с template-scoped
  // rpTemplates/narratorTemplates.translationSystemPrompt — та фича отдельная (Globe-кнопка
  // RP-чата), префикс promptTranslate* здесь маркирует другой, безэнтитный контекст.
  promptTranslateEngine: text("prompt_translate_engine").$type<PromptTranslateEngine>().notNull().default("google"),
  promptTranslateTargetLang: text("prompt_translate_target_lang").notNull().default("en"),
  // Свой системный промпт ИИ-перевода (плейсхолдер {{target_lang}}). NULL/пусто → DEFAULT_TRANSLATION_TEMPLATE.
  promptTranslateSystemPrompt: text("prompt_translate_system_prompt"),
  // "off" — без рассуждения (дефолт: пер-абзацных вызовов может быть много за одно действие
  // пользователя, платить thinking-токены за каждый — дорого и медленно для того, что должно
  // ощущаться мгновенным во время редактирования промпта); иначе — уровень effort.
  promptTranslateReasoningEffort: text("prompt_translate_reasoning_effort").notNull().default("off"),
  // SHA-256 (hex) токена агента ComfyUI на ПК пользователя (см. comfy-agent/). Сам токен показывается
  // один раз при выпуске и не хранится. NULL — агент не подключали или токен отозван.
  comfyAgentTokenHash: text("comfy_agent_token_hash"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
}, (t) => [
  // Агент приходит только с токеном: пользователя ищем по хешу на каждом long-poll.
  uniqueIndex("user_settings_comfy_agent_token_hash_idx").on(t.comfyAgentTokenHash),
]);

export type UserSettings = typeof userSettings.$inferSelect;
export type NewUserSettings = typeof userSettings.$inferInsert;

/**
 * RP-персонажи, созданные пользователем. Базовый набор полей расширяемый — поэтому
 * варианты первого сообщения держим в jsonb (форма элемента ещё будет меняться), а теги
 * в text[] (плоские, вероятная ось будущей фильтрации по БД).
 *
 * id — собственный identity-ключ (bigint, не UUID, как у users):
 * персонаж адресуется только за стеной initData, непредсказуемость не нужна.
 * image (data URL) — nullable: квадратная миниатюра (кроп, выбранный пользователем) для аватара.
 * imageFull (data URL) — nullable: то же фото целиком (уменьшенное, без кадрирования) для
 * полноэкранного просмотра; грузится отдельным запросом, чтобы список тянул только миниатюру.
 */
export const characters = pgTable("characters", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  image: text("image"),
  imageFull: text("image_full"),
  tags: text("tags")
    .array()
    .notNull()
    .default(sql`'{}'`),
  // Примечание «для себя» — хранится только в UI, в LLM-запрос не передаётся (как footnote персоны).
  footnote: text("footnote"),
  prompt: text("prompt").notNull().default(""),
  // Сценарий — промпт, направляющий ИИ по ходу RP. Уходит в запрос отдельным компонентом
  // (characterScenario в promptOrder RP-шаблона). Шифруется как prompt.
  scenario: text("scenario").notNull().default(""),
  firstMessages: jsonb("first_messages")
    .$type<string[]>()
    .notNull()
    .default(sql`'[]'::jsonb`),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export type Character = typeof characters.$inferSelect;
export type NewCharacter = typeof characters.$inferInsert;

/**
 * Персоны пользователя — личность, под которой он выступает в RP-чате.
 * footnote хранится только в UI (не передаётся в LLM).
 */
export const personas = pgTable("personas", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  image: text("image"),
  imageFull: text("image_full"),
  footnote: text("footnote"),
  prompt: text("prompt").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export type Persona = typeof personas.$inferSelect;
export type NewPersona = typeof personas.$inferInsert;

/**
 * Карточки — черновики персонажей/персон в «Мастерской» (`/cards`), отдельная сущность от
 * `characters`/`personas`: не участвует в RP-чате/narrator и ни на что не ссылается. Карточку
 * доводят через ИИ-генерацию до готовой и выгружают в персонажа/персону — конвертация реализована
 * только на уровне webapp (сборка промпта + вызов существующих POST /api/characters и
 * /api/personas), без FK/tracking происхождения в этой схеме — сознательно: `characters`/`personas`
 * не хранят, из какой карточки созданы. Схема растёт миграциями по мере готовности этапов формы.
 *
 * systemPrompt — system-роль в сборке генерации (см. assembleCardBlockPrompt): инструкции ИИ о
 * формате ответа и поблочной генерации (что <example> в первом user-сообщении — только образец
 * структуры, а не готовый ответ). Редактируется пользователем, не зависит от конкретного персонажа.
 * prompt — основной промпт карточки (что за персонаж, вводные для ИИ), уходит user-сообщением;
 * может содержать плейсхолдер {{example}} — на его место при сборке вставляется <example>-блок,
 * собранный из enabled-категорий (title+description); если плейсхолдера нет, блок дописывается в конец.
 * categories — редактируемая пользователем структура карточки (см. CardCategory в @tg-rp-bot/shared):
 * порядок элементов массива = порядок генерации/сборки промпта. content каждой категории — либо
 * ИИ-сгенерированный, либо отредактированный вручную текст блока (пусто = блок ещё не сгенерирован).
 * presetId — пресет сэмплинга для генерации блоков (generation_presets, как у RP-чата/narrator);
 * nullable — карточка существует до того, как пресет выбран, эндпоинт генерации требует его явно.
 * FK без onDelete (= restrict): пресет, используемый карточкой, нельзя удалить (23503 → 409 in_use,
 * как у chats/story_chats).
 * systemPrompt, prompt и текстовые поля categories (title/description/content) шифруются per-user
 * в репозитории, как prompt/footnote у characters.
 */
export const cards = pgTable("cards", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  systemPrompt: text("system_prompt").notNull().default(""),
  prompt: text("prompt").notNull().default(""),
  categories: jsonb("categories").$type<CardCategory[]>().notNull().default(sql`'[]'::jsonb`),
  presetId: bigint("preset_id", { mode: "number" }).references(() => generationPresets.id),
  // Веб-поиск (DeepSeek, через ключ DeepSeek пользователя) при генерации блоков этой карточки: модель
  // сама решает, когда звать web_search (tool_choice: "auto"), в пределах user_settings.webSearchMaxRounds.
  useWebSearch: boolean("use_web_search").notNull().default(false),
  // Уточняющие вопросы пользователю (ask_user, tool_choice: "auto") при генерации блоков этой
  // карточки — модель сама решает, когда не хватает информации, которую знает только пользователь
  // (см. cards/generation/ask-user-tool.ts). Независим от useWebSearch — оба инструмента
  // могут быть включены одновременно.
  useAskUser: boolean("use_ask_user").notNull().default(false),
  // Режим кнопки «с вопросами» (принудительный ask_user): true — первым ходом, false — в конце,
  // после остальных инструментов (см. forceAskUser в cards/generation/tool-loop.ts).
  askUserFirst: boolean("ask_user_first").notNull().default(false),
  // Картинки-референсы внешности (data URL), каждая зашифрована per-user ключом, как и тексты карточки
  // (см. cards.repository.ts). Уходят модели изображениями — см. cards/generation/prompt-assembly.ts.
  referenceImages: jsonb("reference_images").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export type Card = typeof cards.$inferSelect;
export type NewCard = typeof cards.$inferInsert;

/**
 * Шаблоны карточек «Мастерской» (`/card-templates`): системный промпт, поля структуры и тумблеры
 * инструментов, которые webapp копирует в карточку при выборе шаблона. Связи с карточками нет —
 * сознательно: карточка живёт своей копией, правка или удаление шаблона её не затрагивает.
 * systemPrompt и title/description полей шифруются per-user, как те же тексты у cards: шаблон
 * сохраняют прямо из карточки, и в открытом виде он обходил бы её шифрование.
 */
export const cardTemplates = pgTable("card_templates", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  systemPrompt: text("system_prompt").notNull().default(""),
  fields: jsonb("fields").$type<CardField[]>().notNull().default(sql`'[]'::jsonb`),
  useWebSearch: boolean("use_web_search").notNull().default(false),
  useAskUser: boolean("use_ask_user").notNull().default(false),
  askUserFirst: boolean("ask_user_first").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export type CardTemplateRow = typeof cardTemplates.$inferSelect;

/**
 * Чаты «Соавтора» (`/coauthor`): разговор с ИИ над несколькими карточками сразу. Модель видит все
 * карточки чата и предлагает правки блоков, пользователь принимает или отклоняет их.
 * cardIds — карточки чата по порядку (не FK: удалённая карточка просто пропадает из чата на чтении).
 * systemPrompt — своя редактируемая часть промпта; пустая строка — стандартная (см. @tg-rp-bot/shared).
 * state — вся переписка с моделью, предложенные правки и ожидающие вопросы одним JSON (CoauthorState
 * в coauthor/turn/state.ts), зашифрованным per-user целиком: там тексты карточек и чата.
 * presetId — FK без onDelete, как у cards: используемый пресет нельзя удалить.
 */
export const coauthorChats = pgTable("coauthor_chats", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  cardIds: jsonb("card_ids").$type<number[]>().notNull().default(sql`'[]'::jsonb`),
  presetId: bigint("preset_id", { mode: "number" }).references(() => generationPresets.id),
  systemPrompt: text("system_prompt").notNull().default(""),
  useWebSearch: boolean("use_web_search").notNull().default(false),
  // Картинки-референсы карточек уходят модели (только модели со зрением, см. turn/prompt.ts).
  useImages: boolean("use_images").notNull().default(true),
  // Лимиты хода ИИ (COAUTHOR_LIMITS в @tg-rp-bot/shared): вызовов модели за запуск, правок блоков и пауз на
  // вопросы за сообщение пользователя. Дефолты совпадают с COAUTHOR_LIMITS.*.default.
  maxRounds: integer("max_rounds").notNull().default(8),
  maxEdits: integer("max_edits").notNull().default(24),
  maxQuestions: integer("max_questions").notNull().default(2),
  state: text("state").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export type CoauthorChatRow = typeof coauthorChats.$inferSelect;

/**
 * Пресеты настроек генерации («Настройки ответа ИИ»). Один пользователь — много пресетов,
 * описывающих, КАК нейросеть сэмплирует ответ (сэмплинг, лимиты токенов, reasoning). Режимо-
 * независим — общий для RP-чата и narrator (промпты живут отдельно: у RP-чата — в rp_templates,
 * у narrator — в narrator_templates). Имена полей подобраны под прямой маппинг в OpenAI-совместимое тело запроса.
 *
 * Параметры сэмплинга — nullable: null означает «не передавать значение» (провайдер применит
 * своё). Важно, что null ≠ 0, иначе temperature:0 / presencePenalty:0 нельзя было бы отличить
 * от «выключено».
 */
export const generationPresets = pgTable("generation_presets", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  // Id модели DeepSeek (из GET /models). NULL → DEFAULT_DEEPSEEK_MODEL (см. llm/constants.ts).
  model: text("model"),

  // Лимиты токенов (не сэмплинг). contextUnlimited скрывает contextSize в UI.
  contextUnlimited: boolean("context_unlimited").notNull().default(false),
  contextSize: integer("context_size"),
  maxTokens: integer("max_tokens"),
  streaming: boolean("streaming").notNull().default(false),

  // Параметры сэмплинга — nullable (null = не передавать). Только те, что применяет DeepSeek.
  temperature: real("temperature"),
  topP: real("top_p"),

  // Рассуждение (reasoning). effort: low | high | max (или null).
  requestReasoning: boolean("request_reasoning").notNull().default(false),
  reasoningEffort: text("reasoning_effort").$type<ReasoningEffort>(),

  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export type GenerationPreset = typeof generationPresets.$inferSelect;
export type NewGenerationPreset = typeof generationPresets.$inferInsert;

/**
 * RP-шаблон — источник промптов и порядка сборки запроса RP-чата (системный промпт, сценарий,
 * инструкция после истории, служебный шаблон impersonate, промпт ИИ-перевода). Отдельно от
 * generation_presets, который остаётся источником ТОЛЬКО сэмплинга (режимо-независим, шарится
 * между RP и narrator) — зеркало narrator_templates для RP-режима.
 */
export const rpTemplates = pgTable("rp_templates", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  systemPrompt: text("system_prompt").notNull().default(""),
  auxiliarySystemPrompt: text("auxiliary_system_prompt").notNull().default(""),
  postHistoryInstruction: text("post_history_instruction").notNull().default(""),
  // Служебный: шаблон системной инструкции для генерации реплики от лица пользователя
  // (impersonate). Плейсхолдеры: {{char}} {{user}} {{char_prompt}} {{user_prompt}}
  // {{system_prompt}} {{aux_prompt}}; история чата уходит отдельным user-сообщением.
  userPersonaPrompt: text("user_persona_prompt").notNull().default(""),
  // Стримить ли текст при генерации реплики от лица пользователя.
  userPersonaStreaming: boolean("user_persona_streaming").notNull().default(true),
  // Служебный: системный промпт для ИИ-перевода черновика сообщения (режим «ИИ» в шторе перевода).
  // Плейсхолдер {{target_lang}} — полное англ. название целевого языка; текст уходит ролью user.
  // Пусто → дефолтный шаблон (DEFAULT_TRANSLATION_TEMPLATE в translate/engine/translate.constants.ts).
  translationSystemPrompt: text("translation_system_prompt").notNull().default(""),
  // Порядок и включённость компонентов запроса. Дефолт — канонический порядок;
  // userDescription выключен (пользователь включает вручную, когда нужна персона).
  promptOrder: jsonb("prompt_order")
    .$type<PromptOrderItem[]>()
    .notNull()
    .default(
      sql`'[{"id":"system","enabled":true},{"id":"characterDescription","enabled":true},{"id":"userDescription","enabled":false},{"id":"auxiliary","enabled":true},{"id":"characterScenario","enabled":false},{"id":"history","enabled":true},{"id":"postHistory","enabled":true}]'::jsonb`,
    ),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export type RpTemplate = typeof rpTemplates.$inferSelect;
export type NewRpTemplate = typeof rpTemplates.$inferInsert;

/**
 * RP-чаты: один чат = персонаж + обязательная персона + RP-шаблон (промпты) + пресет (сэмплинг).
 * activeMessageId — «курсор» активной ветки (лист дерева сообщений).
 * Намеренно НЕ FK: chats ↔ messages образуют цикл, Drizzle/Postgres требовал бы deferrable.
 * Целостность гарантируется кодом (репозиторий).
 */
export const chats = pgTable("chats", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  characterId: bigint("character_id", { mode: "number" })
    .notNull()
    .references(() => characters.id),
  personaId: bigint("persona_id", { mode: "number" })
    .notNull()
    .references(() => personas.id),
  // Шаблон и пресет обязательны. FK без onDelete = NO ACTION (restrict): удаление используемого
  // шаблона/пресета блокируется на уровне БД (23503 → 409 in_use), как у story_chats.
  templateId: bigint("template_id", { mode: "number" })
    .notNull()
    .references(() => rpTemplates.id),
  presetId: bigint("preset_id", { mode: "number" })
    .notNull()
    .references(() => generationPresets.id),
  // Пользовательское название чата (зашифровано per-user, как content сообщений).
  // null → в UI показываем имя персонажа (поведение по умолчанию).
  title: text("title"),
  activeMessageId: bigint("active_message_id", { mode: "number" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export type Chat = typeof chats.$inferSelect;
export type NewChat = typeof chats.$inferInsert;

/**
 * Сообщения чата в виде дерева (parentId = null → корень ветки).
 * Несколько детей одного родителя — «альтернативы»; активный путь отслеживается через
 * chats.activeMessageId (курсор на листе).
 * translations — JSON-кэш переводов: { "ru": "...", "en": "..." }.
 */
export const messages = pgTable("messages", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  chatId: bigint("chat_id", { mode: "number" })
    .notNull()
    .references(() => chats.id, { onDelete: "cascade" }),
  parentId: bigint("parent_id", { mode: "number" }).references(
    (): AnyPgColumn => messages.id,
    { onDelete: "cascade" },
  ),
  role: text("role").$type<"user" | "assistant">().notNull(),
  content: text("content").notNull(),
  translations: jsonb("translations").$type<Record<string, string>>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export type Message = typeof messages.$inferSelect;
export type NewMessage = typeof messages.$inferInsert;

/**
 * Настройки перевода для конкретного чата.
 * translateScope определяет, на каких сообщениях показывать кнопку Globe:
 *   "all" = на всех, "assistant" = только ИИ-ответы, "user" = только реплики игрока.
 */
export const chatSettings = pgTable("chat_settings", {
  chatId: bigint("chat_id", { mode: "number" })
    .primaryKey()
    .references(() => chats.id, { onDelete: "cascade" }),
  translateEnabled: boolean("translate_enabled").notNull().default(false),
  translateTargetLang: text("translate_target_lang").notNull().default("ru"),
  translateScope: text("translate_scope")
    .$type<TranslateScope>()
    .notNull()
    .default("assistant"),
  autoTranslateScope: text("auto_translate_scope")
    .$type<AutoTranslateScope>()
    .notNull()
    .default("none"),
  // Метод перевода закэшированных сообщений (кнопка Globe): "google" — Google Translate,
  // "ai" — LLM с промптом перевода из RP-шаблона (translationSystemPrompt).
  translateMethod: text("translate_method").$type<PromptTranslateEngine>().notNull().default("google"),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export type ChatSettings = typeof chatSettings.$inferSelect;
export type NewChatSettings = typeof chatSettings.$inferInsert;

/**
 * Сгенерированные ИИ варианты реплики «от лица пользователя» (impersonate).
 * Привязаны к «моменту» диалога = parentMessageId (сообщение, после которого пишется реплика,
 * = chats.activeMessageId на время генерации). parentMessageId = null → начало чата (нет родителя).
 * Каскад: вариант удаляется при удалении сообщения-момента или всего чата.
 * Не более 20 на момент — FIFO-эвикт в репозитории (insertVariant).
 */
export const impersonationVariants = pgTable("impersonation_variants", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  chatId: bigint("chat_id", { mode: "number" })
    .notNull()
    .references(() => chats.id, { onDelete: "cascade" }),
  parentMessageId: bigint("parent_message_id", { mode: "number" }).references(
    () => messages.id,
    { onDelete: "cascade" },
  ),
  content: text("content").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export type ImpersonationVariant = typeof impersonationVariants.$inferSelect;
export type NewImpersonationVariant = typeof impersonationVariants.$inferInsert;

// ─── Narrator-режим («Режиссёр истории») ────────────────────────────────────────

/**
 * Книга знаний (lorebook) — переиспользуемый набор фактов о мире/персонажах для narrator-режима.
 * Самостоятельная сущность (как characters/personas/presets): одну книгу можно привязать к разным
 * историям. Сами факты лежат в knowledge_book_entries.
 */
export const knowledgeBooks = pgTable("knowledge_books", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export type KnowledgeBook = typeof knowledgeBooks.$inferSelect;
export type NewKnowledgeBook = typeof knowledgeBooks.$inferInsert;

/**
 * Запись книги знаний. Три вида: ссылка на персонажа (characterId — карточка рендерится из characters,
 * без копий), ссылка на персону (personaId — аналогично, из personas) ИЛИ свободный текст (content).
 * Ветки взаимоисключающие (ровно одна ненулевая/непустая). activation — поэлементная: always_on
 * (всегда в промпте, если enabled) или keyword (дополнительно к enabled — только если одно из
 * keywords встретилось в последних keywordDepth сообщениях истории, см. matchesTriggerKeywords).
 * name — метка ТОЛЬКО для UI, в LLM не уходит (как footnote у персонажей). sortOrder — порядок показа/вставки.
 */
export const knowledgeBookEntries = pgTable("knowledge_book_entries", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  bookId: bigint("book_id", { mode: "number" })
    .notNull()
    .references(() => knowledgeBooks.id, { onDelete: "cascade" }),
  // Метка записи для удобства чтения списка — в промпт НЕ передаётся.
  name: text("name").notNull().default(""),
  enabled: boolean("enabled").notNull().default(true),
  activation: text("activation")
    .$type<"always_on" | "keyword">()
    .notNull()
    .default("always_on"),
  // Запись-персонаж: ссылка на карточку. set null при удалении персонажа — запись не пропадает молча,
  // UI покажет «персонаж удалён» (а каскад снёс бы контент книги из-за правки в другом разделе).
  characterId: bigint("character_id", { mode: "number" }).references(() => characters.id, {
    onDelete: "set null",
  }),
  // Запись-персона: ссылка на персону. Симметрично characterId (set null при удалении персоны).
  personaId: bigint("persona_id", { mode: "number" }).references(() => personas.id, {
    onDelete: "set null",
  }),
  // Значение для недостающей стороны в narrator-промпте: у записи-персонажа закрывает {{user}}
  // (нет отыгрываемой персоны), у записи-персоны — {{char}} (нет закреплённого персонажа).
  // Обязательно на уровне контроллера, если промпт содержит соответствующий плейсхолдер.
  alias: text("alias").notNull().default(""),
  content: text("content").notNull().default(""),
  keywords: text("keywords")
    .array()
    .notNull()
    .default(sql`'{}'`),
  // Глубина поиска триггеров для activation="keyword": сколько последних сообщений истории (user +
  // assistant) сканировать на совпадение с keywords. Для always_on поле не используется.
  keywordDepth: integer("keyword_depth").notNull().default(10),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export type KnowledgeBookEntry = typeof knowledgeBookEntries.$inferSelect;
export type NewKnowledgeBookEntry = typeof knowledgeBookEntries.$inferInsert;

/**
 * Narrator-шаблон — переиспользуемый источник промптов narrator-режима (нарратор-инструкция:
 * «веди сцену, озвучивай всех персонажей, заканчивай на крючке…») + вспомогательный промпт и порядок
 * сборки запроса. Отдельно от generation_presets, который остаётся источником ТОЛЬКО сэмплинга
 * (режимо-независим, шарится между RP и narrator).
 */
export const narratorTemplates = pgTable("narrator_templates", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  systemPrompt: text("system_prompt").notNull().default(""),
  // Вспомогательный системный промпт — дополнительный блок поверх основного (как у пресета).
  auxiliarySystemPrompt: text("auxiliary_system_prompt").notNull().default(""),
  // Инструкция «после истории» (по образцу postHistoryInstruction у пресета).
  postHistoryInstruction: text("post_history_instruction").notNull().default(""),
  // Системный промпт ИИ-перевода (для шторы перевода черновика в narrator; зеркало пресета).
  translationSystemPrompt: text("translation_system_prompt").notNull().default(""),
  // Прежний промпт для пересказов оставляем только для сохранности данных.
  legacyCompactionPrompt: text("compaction_prompt").notNull().default(""),
  compactionPrompt: text("memory_prompt").notNull().default(""),
  // Маркер-триггер «продолжай» (см. CONTINUE_MARKER) — обязателен к заполнению в форме; дефолт
  // колонки = текущий встроенный маркер, чтобы существующие шаблоны не поменяли поведение.
  continueMarker: text("continue_marker").notNull().default("Continue the story."),
  // Синтетический leading-user перед корнем (см. LEADING_USER_MARKER) — обязателен к заполнению.
  leadingUserMarker: text("leading_user_marker").notNull().default("Begin the story."),
  // Порядок и включённость компонентов narrator-запроса. Дефолт — канонический порядок;
  // premise идёт после auxiliary, compact — перед history, postHistory выключен (включается вручную).
  promptOrder: jsonb("prompt_order")
    .$type<StoryPromptOrderItem[]>()
    .notNull()
    .default(
      sql`'[{"id":"system","enabled":true},{"id":"lorebook","enabled":true},{"id":"auxiliary","enabled":true},{"id":"premise","enabled":true},{"id":"compact","enabled":true},{"id":"history","enabled":true},{"id":"postHistory","enabled":false}]'::jsonb`,
    ),
  // Схлопнуть все non-history компоненты (всё, что стоит ДО history в promptOrder) в одно
  // system-сообщение, обернув каждый блок в <componentId>…</componentId> — см. storyPromptBuilder.
  mergeSystemPrompts: boolean("merge_system_prompts").notNull().default(false),
  // Рассуждение для ИИ-перевода, независимо от пресета: "off" = отключено; иначе — уровень effort
  // (low|high|max). Обязательное поле, дефолт "high" — см. resolveTranslationReasoning.
  translationReasoningEffort: text("translation_reasoning_effort").$type<TranslationReasoningLevel>().notNull().default("high"),
  // Перевод по абзацам: делит текст на абзацы (2+ переноса строки) и переводит каждый отдельным
  // запросом к LLM параллельно (см. translateParagraphs.ts) — при включённом мышлении (thinking)
  // модель иначе думает непропорционально долго на большом тексте целиком, а мышление отключать
  // не хотим (без него перевод менее осознанный). Работает только для ИИ-режима перевода — Google
  // Translate не страдает от долгого мышления и всегда переводит текст целиком.
  translatePerParagraph: boolean("translate_per_paragraph").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export type NarratorTemplate = typeof narratorTemplates.$inferSelect;
export type NewNarratorTemplate = typeof narratorTemplates.$inferInsert;

/**
 * Narrator-история: ИИ ведёт повествование, пользователь — режиссёр. Отдельно от chats (без персоны/
 * одного персонажа — персонажи берутся из книги знаний). bookId/templateId/presetId обязательны;
 * template — источник системного промпта; preset — только сэмплинг. Авторское открытие (дословный
 * бит 1) живёт только в story_messages (корневой узел, parentId null) — здесь не дублируется.
 * premise (зашифрован) опционален — системная вводная «куда вести сцену».
 * activeMessageId — курсор активной ветки; намеренно НЕ FK (цикл story_chats ↔ story_messages).
 */
export const storyChats = pgTable("story_chats", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  bookId: bigint("book_id", { mode: "number" })
    .notNull()
    .references(() => knowledgeBooks.id),
  // Шаблон и пресет обязательны (как у RP-чата). FK без onDelete = NO ACTION (restrict):
  // удаление используемого шаблона/пресета блокируется на уровне БД (23503 → 409 in_use).
  templateId: bigint("template_id", { mode: "number" })
    .notNull()
    .references(() => narratorTemplates.id),
  presetId: bigint("preset_id", { mode: "number" })
    .notNull()
    .references(() => generationPresets.id),
  title: text("title"),
  // Системная вводная (куда вести сцену), опц. — пустая строка = не задано. Зашифровано per-user.
  premise: text("premise").notNull().default(""),
  activeMessageId: bigint("active_message_id", { mode: "number" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export type StoryChat = typeof storyChats.$inferSelect;
export type NewStoryChat = typeof storyChats.$inferInsert;

/**
 * Сообщения narrator-истории в виде дерева (parentId = null → корень = openingBeat).
 * kind: beat — бит истории (assistant); continue — «Дальше» (user, эфемерный); directive — режиссёрская
 * директива (user, эфемерная). Эфемерные user-узлы нейтрализуются при сборке контекста (кроме живого).
 */
export const storyMessages = pgTable("story_messages", {
  // У хода это снимок генерации, у бита — состояние для новых продолжений.
  memoryVersionId: bigint("memory_version_id", { mode: "number" }),
  memoryEnabled: boolean("memory_enabled"),
  requestId: uuid("request_id").unique(),
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  storyChatId: bigint("story_chat_id", { mode: "number" })
    .notNull()
    .references(() => storyChats.id, { onDelete: "cascade" }),
  parentId: bigint("parent_id", { mode: "number" }).references(
    (): AnyPgColumn => storyMessages.id,
    { onDelete: "cascade" },
  ),
  role: text("role").$type<"user" | "assistant">().notNull(),
  kind: text("kind").$type<"beat" | "continue" | "directive">().notNull(),
  content: text("content").notNull(),
  // JSON-кэш переводов { "ru": "...", "en": "..." }, как у messages.translations. Значения
  // зашифрованы per-user (см. saveStoryTranslation / decryptStoryTranslations).
  translations: jsonb("translations").$type<Record<string, string>>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export type StoryMessage = typeof storyMessages.$inferSelect;
export type NewStoryMessage = typeof storyMessages.$inferInsert;

export const storyMemory = pgTable("story_memory_versions", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  storyChatId: bigint("story_chat_id", { mode: "number" }).notNull().references(() => storyChats.id, { onDelete: "cascade" }),
  pointId: bigint("point_id", { mode: "number" }).notNull().references(() => storyMessages.id, { onDelete: "cascade" }),
  previousId: bigint("previous_id", { mode: "number" }).references((): AnyPgColumn => storyMemory.id, { onDelete: "set null" }),
  coveredThrough: bigint("covered_through", { mode: "number" }).references(() => storyMessages.id, { onDelete: "cascade" }),
  source: text("source").$type<MemoryVersion["source"]>().notNull(),
  memory: text("memory").notNull(),
  pinned: text("pinned").notNull(),
  requestId: uuid("request_id").unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("story_memory_story_idx").on(t.storyChatId)]);

/**
 * Настройки перевода истории (Narrator) — зеркало chatSettings под story_chats.
 * translateScope: на каких ходах показывать кнопку Globe — "all" = все, "assistant" = биты ИИ,
 * "user" = режиссёрские директивы. autoTranslateScope — что переводить сразу при появлении.
 */
export const storySettings = pgTable("story_settings", {
  storyChatId: bigint("story_chat_id", { mode: "number" })
    .primaryKey()
    .references(() => storyChats.id, { onDelete: "cascade" }),
  translateEnabled: boolean("translate_enabled").notNull().default(false),
  translateTargetLang: text("translate_target_lang").notNull().default("ru"),
  translateScope: text("translate_scope")
    .$type<TranslateScope>()
    .notNull()
    .default("assistant"),
  autoTranslateScope: text("auto_translate_scope")
    .$type<AutoTranslateScope>()
    .notNull()
    .default("none"),
  // Метод перевода закэшированных сообщений — зеркало chatSettings.translateMethod.
  translateMethod: text("translate_method").$type<PromptTranslateEngine>().notNull().default("google"),
  // Сжатие истории (compact). compactEnabled — мастер-тумблер чата (вместе с компонентом compact
  // шаблона разрешает обновление и применение памяти). compactAutoEnabled — авто-триггер по лимиту.
  // compactFloorTokens и compactWords сохраняются только для совместимости со старой схемой.
  compactEnabled: boolean("compact_enabled").notNull().default(false),
  compactAutoEnabled: boolean("compact_auto_enabled").notNull().default(false),
  compactFloorTokens: integer("compact_floor_tokens").notNull().default(0),
  compactPortion: integer("compact_portion").notNull().default(10000),
  compactWords: integer("compact_words").notNull().default(200),
  // Быстрый откат: кнопка в тулбаре под каждым битом (кроме последнего), переносящая курсор
  // истории на этот бит — короткий путь к тому же, что делает клик по узлу в графе веток.
  quickRollbackEnabled: boolean("quick_rollback_enabled").notNull().default(false),
  // Кнопка редактирования текста бита в тулбаре сообщения — правка на месте (без перегенерации
  // и без нового сиблинга в дереве), см. updateStoryBeatContent.
  editEnabled: boolean("edit_enabled").notNull().default(false),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export type StorySettings = typeof storySettings.$inferSelect;
export type NewStorySettings = typeof storySettings.$inferInsert;

/**
 * Архив пересказов до миграции 0059. Сборка запросов его игнорирует. Один ряд = пересказ диапазона активного пути,
 * привязанного к id сообщений-якорей (fromAnchorId эксклюзивно/null = от корня; toAnchorId инклюзивно).
 * Тексты архива остаются зашифрованы ключом владельца.
 */
export const storyCompactions = pgTable("story_compactions", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  storyChatId: bigint("story_chat_id", { mode: "number" })
    .notNull()
    .references(() => storyChats.id, { onDelete: "cascade" }),
  // Порядок в цепочке (0,1,2…) — пересказы образуют префикс от корня.
  seq: integer("seq").notNull(),
  // Границы покрытого диапазона активного пути. НЕ FK (как activeMessageId).
  fromAnchorId: bigint("from_anchor_id", { mode: "number" }),
  toAnchorId: bigint("to_anchor_id", { mode: "number" }).notNull(),
  // Текст пересказа, зашифрован per-user.
  summary: text("summary").notNull(),
  // Метаданные диапазона (для статистики/отладки).
  coveredCount: integer("covered_count").notNull().default(0),
  coveredTokens: integer("covered_tokens").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export type StoryCompaction = typeof storyCompactions.$inferSelect;
export type NewStoryCompaction = typeof storyCompactions.$inferInsert;

/**
 * Холсты раздела «Картинки» (`/images`): редактирование картинок в ComfyUI пользователя через агента
 * (docs/comfy-agent.md, docs/plan/image-generation.md). Своё у каждого холста: прикреплённые картинки,
 * модель, черновик промпта, черновики результатов и сохранённые варианты (image_canvas_items).
 * prompt и картинки (references, referenceThumbs — data URL) шифруются per-user, как референсы карточек.
 * gen* — текущая генерация: сервер ведёт её сам (prompt_id в ComfyUI) и после перезапуска продолжает
 * следить за ней; genRequest — зашифрованный JSON параметров запуска (промпт, модель, seed) для черновика.
 */
export const imageCanvases = pgTable("image_canvases", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  model: text("model").notNull().default("qwen"),
  resolution: integer("resolution").$type<CanvasResolution>().notNull().default(1024),
  prompt: text("prompt").notNull().default(""),
  references: jsonb("references").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  referenceThumbs: jsonb("reference_thumbs").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  genStatus: text("gen_status").notNull().default("idle"),
  genPromptId: text("gen_prompt_id"),
  genStartedAt: timestamp("gen_started_at", { withTimezone: true }),
  genError: text("gen_error"),
  genRequest: text("gen_request"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export type ImageCanvasRow = typeof imageCanvases.$inferSelect;

/**
 * Результаты генерации холста: kind "draft" — несохранённый (не больше MAX_CANVAS_DRAFTS, старые
 * вытесняются), "variant" — сохранённый пользователем (миниатюра thumb появляется при сохранении).
 * image, thumb, prompt шифруются per-user. Картинка — PNG из ComfyUI data URL'ом (~1,5–2 МБ).
 */
export const imageCanvasItems = pgTable(
  "image_canvas_items",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    canvasId: bigint("canvas_id", { mode: "number" })
      .notNull()
      .references(() => imageCanvases.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    image: text("image").notNull(),
    thumb: text("thumb"),
    prompt: text("prompt").notNull().default(""),
    model: text("model").notNull(),
    resolution: integer("resolution").$type<CanvasResolution>().notNull().default(1024),
    seed: bigint("seed", { mode: "number" }).notNull(),
    width: integer("width"),
    height: integer("height"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("image_canvas_items_canvas_idx").on(t.canvasId, t.kind)],
);

export type ImageCanvasItemRow = typeof imageCanvasItems.$inferSelect;
