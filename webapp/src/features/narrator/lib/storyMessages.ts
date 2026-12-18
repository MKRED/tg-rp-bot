import type { StoryMessage, StorySettings } from "../types/story";

/** Кладёт перевод сообщения в ленту (или убирает его при text = null). Остальные языки не трогает. */
export function withStoryTranslation(
  messages: StoryMessage[],
  messageId: number,
  lang: string,
  text: string | null,
): StoryMessage[] {
  return messages.map((m) => {
    if (m.id !== messageId) return m;
    const { [lang]: _old, ...rest } = m.translations ?? {};
    return { ...m, translations: text === null ? rest : { ...rest, [lang]: text } };
  });
}

/**
 * За время загрузки истории перевод мог прийти, обновиться или удалиться. Берём путь с сервера,
 * перенося только изменения за время запроса и только для того же исходного текста.
 */
export function mergeStoryTranslations(
  before: StoryMessage[],
  current: StoryMessage[],
  incoming: StoryMessage[],
): StoryMessage[] {
  if (before === current) return incoming;
  const initial = new Map(before.map((m) => [m.id, m.translations]));
  const local = new Map(current.map((m) => [m.id, m]));
  return incoming.map((message) => {
    const latest = local.get(message.id);
    const previous = initial.get(message.id);
    if (!latest || latest.content !== message.content || latest.translations === previous) return message;

    const translations = { ...message.translations };
    const languages = new Set([...Object.keys(previous ?? {}), ...Object.keys(latest.translations ?? {})]);
    for (const lang of languages) {
      const text = latest.translations?.[lang];
      if (text === previous?.[lang]) continue;
      if (text === undefined) delete translations[lang];
      else translations[lang] = text;
    }
    return { ...message, translations };
  });
}

/**
 * Кнопка перевода на сообщении и сразу ли показывать перевод (автоперевод) — по настройкам истории.
 * Роль assistant — бит, user — директива; технические «Дальше» (continue) не переводятся.
 */
export function storyTranslateFlags(settings: StorySettings, message: Pick<StoryMessage, "role" | "kind">) {
  const { translateEnabled, translateScope, autoTranslateScope } = settings;
  const on = translateEnabled && message.kind !== "continue";
  return {
    button: on && (translateScope === "all" || translateScope === message.role),
    autoShow: on && (autoTranslateScope === "all" || autoTranslateScope === message.role),
  };
}

/** Перед битом стоит «Дальше» без директивы — бит отделяем орнаментом, иначе он слился бы с предыдущим. */
export function followsContinue(messages: StoryMessage[], index: number): boolean {
  return messages[index - 1]?.kind === "continue";
}
