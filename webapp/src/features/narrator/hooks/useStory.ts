import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ApiError } from "../../../shared/api/client";
import { getStory } from "../api/stories-api";
import { mergeStoryTranslations } from "../lib/storyMessages";
import type { StoryDetail, StoryMessage } from "../types/story";

/** Чем кончилась первая загрузка: ошибкой сети/сервера (можно повторить) или «нет такой истории». */
export type StoryLoadError = "failed" | "not_found";

/**
 * Загружает историю и держит локальный массив сообщений активного пути. reload() тихо перезапрашивает
 * историю (после генерации/ветвления/удаления — пересинхронизировать активный путь), retry() повторяет
 * первую загрузку после ошибки.
 */
export function useStory(id: number) {
  const [story, setStory] = useState<StoryDetail>();
  const [messages, setMessages] = useState<StoryMessage[]>([]);
  const [loading, setLoading] = useState(true);
  // Ошибка только первой загрузки: провал тихого reload не должен подменять уже показанную историю.
  const [error, setError] = useState<StoryLoadError | null>(null);
  const [attempt, setAttempt] = useState(0);

  // Генерация может вызвать reload из старого замыкания. Нужна лента на момент запроса.
  const messagesRef = useRef(messages);
  useLayoutEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  // onApplied вызывается в том же setState-батче, что и setStory/setMessages — чтобы вызывающий
  // мог снять стримящийся текст одновременно с появлением реального бита (без «дёрганья» ленты:
  // иначе сначала исчезает стрим → лента короче → скролл прыгает вверх, потом приходит бит → вниз).
  // При ошибке передаём null вместо пути, чтобы вызывающий всё равно мог снять потоковый бит.
  const reload = useCallback(
    (onApplied?: (messages: StoryMessage[] | null) => void) => {
      const before = messagesRef.current;
      return getStory(id)
        .then((res) => {
          setStory(res.story);
          setMessages((current) => mergeStoryTranslations(before, current, res.story.messages));
          onApplied?.(res.story.messages);
        })
        .catch((err: unknown) => {
          onApplied?.(null);
          throw err;
        });
    },
    [id],
  );

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    getStory(id)
      .then((res) => {
        if (cancelled) return;
        setStory(res.story);
        setMessages(res.story.messages);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        console.error("Failed to load story", err);
        setError(err instanceof ApiError && err.status === 404 ? "not_found" : "failed");
      })
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [id, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  return { story, messages, setMessages, loading, error, reload, retry };
}
