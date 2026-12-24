import { useCallback, useEffect, useId, useState, type Dispatch, type SetStateAction } from "react";
import { type ToastOptions, useToast } from "../../../shared/toast";
import { advanceStory, regenerateBeat, type StoryStreamEvents } from "../api/stories-api";
import type { StoryMessage } from "../types/story";

interface GenerationOptions {
  pointId?: number;
  setMessages: Dispatch<SetStateAction<StoryMessage[]>>;
  /** Тихо перезапросить историю; onApplied — в том же батче, что и новая лента. Бросает при неудаче. */
  reload: (onApplied?: (messages: StoryMessage[] | null) => void) => Promise<void>;
  /** Подтверждённый ход или готовый бит при перезагрузке не анимируем повторно. */
  onMessageConfirmed?: (message: StoryMessage) => void;
  onAccepted?: () => void;
  /** Сервер откатил подтверждённый ход — вернуть текст в поле. */
  onDirectiveLost?: (directive: string) => void;
}

const NETWORK_ERROR = "Не удалось получить ответ — проверьте соединение и попробуйте ещё раз";

/**
 * Генерация следующего бита: «Дальше»/директива и перегенерация последнего бита. Держит текст потока
 * (null — генерации нет), уведомление о сжатии и флаг занятости.
 */
export function useStoryGeneration(
  storyId: number,
  { pointId, setMessages, reload, onMessageConfirmed, onDirectiveLost, onAccepted }: GenerationOptions,
) {
  const { showToast, hideToast } = useToast();
  const [sending, setSending] = useState(false);
  const [streamingText, setStreamingText] = useState<string | null>(null);
  const [notice, setNotice] = useState<ToastOptions | null>(null);
  const noticeId = useId();

  // Устаревшая подсказка не должна сопровождать новый ход или соседнюю ветку.
  useEffect(() => setNotice(null), [storyId, pointId]);
  useEffect(() => {
    if (!notice) return;
    showToast({ ...notice, id: noticeId });
    return () => {
      hideToast(noticeId);
    };
  }, [notice, noticeId, showToast, hideToast]);

  // Пересинхронизация после генерации. Поток снимаем в том же батче, что и новую ленту, — иначе лента
  // на миг укоротилась бы (скролл вверх) до прихода бита (скролл обратно вниз).
  const resync = useCallback(
    (onLoaded?: (messages: StoryMessage[]) => void) =>
      reload((messages) => {
        setStreamingText(null);

        if (messages) onLoaded?.(messages);
      }).catch((err) => {
        console.error("Failed to reload story", err);
        showToast({ type: "error", message: "Не удалось обновить историю" });
      }),
    [reload, showToast],
  );

  const run = useCallback(
    async (start: (events: StoryStreamEvents) => Promise<void>, onFail: (confirmedId: number | null) => Promise<void> | void) => {
      setSending(true);
      setNotice(null);
      let confirmedId: number | null = null;
      let finished = false;
      // Пересинхронизацию дожидаемся до снятия sending: иначе новый ход, начатый пока reload в полёте,
      // получил бы поздний onApplied — тот оборвал бы его поток и затёр бы его директиву в ленте.
      let pending: Promise<void> | null = null;
      const fail = (message: string) => {
        if (finished) return;
        finished = true;
        setStreamingText(null);

        // До подтверждения хода ошибка заменяет прогресс сжатия и исчезает при уходе из истории.
        // После подтверждения восстановление черновика сбрасывает подсказки, поэтому ошибку показываем отдельно.
        if (confirmedId === null) setNotice({ type: "error", message });
        else showToast({ type: "error", message });
        pending = Promise.resolve(onFail(confirmedId));
      };
      try {
        await start({
          onUserMessage: (msg) => {
            if (finished || confirmedId !== null) return;
            confirmedId = msg.id;
            onAccepted?.();
            setStreamingText("");
            if (msg.kind === "directive") onMessageConfirmed?.(msg);

            setMessages((prev) => [...prev, msg]);
          },
          onStatus: (phase, steps) => {
            if (finished || phase !== "compacting") return;
            setNotice({
              type: "info",
              message:
                steps > 1
                  ? `Потребуется около ${steps} сжатий. За одно нажатие сжимаем одну порцию.`
                  : "Сжимаем одну порцию истории…",
              duration: 5000,
            });
          },
          onCompacted: (message) => {
            finished = true;
            setNotice({ type: "info", message, duration: 8500 });
          },
          onHistoryTrimmed: (message) => showToast({ type: "info", message, duration: 5500 }),
          onToken: (text) => {
            setStreamingText((prev) => (prev ?? "") + text);
          },
          onReset: () => setStreamingText(""), // ретрай на сервере: стираем плохой ответ
          onDone: (beat) => {
            finished = true;
            onMessageConfirmed?.(beat);
            pending = resync();
          },
          onError: fail,
        });
        // Поток закрылся без done и без error (обрыв соединения посреди ответа) — бит не пришёл.
        if (!finished) fail(NETWORK_ERROR);
      } catch (err) {
        // Сетевое исключение (offline, обрыв) ридер SSE в onError не превращает — снимаем поток здесь.
        console.error("Story generation failed", err);
        fail(NETWORK_ERROR);
      } finally {
        await pending;
        setSending(false);
      }
    },
    [setMessages, showToast, onMessageConfirmed, resync, onAccepted],
  );

  /** Пустая директива — «Дальше», иначе — режиссёрская директива. */
  const advance = useCallback(
    (directive: string) => {
      if (sending) return;

      void run(
        (events) => advanceStory(storyId, pointId, directive, events),
        (confirmedId) => {
          if (confirmedId === null) return; // Черновик ещё в поле ввода.
          // При ошибке генерации сервер откатывает ход. При обрыве сети ход мог сохраниться.
          return resync((messages) => {
            if (directive && !messages.some((m) => m.id === confirmedId)) onDirectiveLost?.(directive);
          });
        },
      );
    },
    [sending, run, storyId, pointId, resync, onDirectiveLost],
  );

  const regenerate = useCallback(
    (beatId: number) => {
      if (sending) return;
      // Перегенерируемый бит убираем сразу — его место займёт потоковый. Вернётся новым вариантом после
      // генерации; при ошибке — reload вернёт исходный (сервер откатил курсор).
      setStreamingText("");
      setMessages((prev) => prev.filter((m) => m.id !== beatId));
      void run(
        (events) => regenerateBeat(storyId, beatId, events),
        () => resync(),
      );
    },
    [sending, run, storyId, setMessages, resync],
  );

  return { advance, regenerate, sending, streamingText, clearNotice: () => setNotice(null) };
}
