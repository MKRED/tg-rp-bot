import { useCallback, useState, type Dispatch, type SetStateAction } from "react";
import { useToast } from "../../../shared/toast";
import { advanceStory, regenerateBeat, type StoryStreamEvents } from "../api/stories-api";
import type { StoryMessage } from "../types/story";

interface GenerationOptions {
  setMessages: Dispatch<SetStateAction<StoryMessage[]>>;
  /** Тихо перезапросить историю; onApplied — в том же батче, что и новая лента. Бросает при неудаче. */
  reload: (onApplied?: (messages: StoryMessage[] | null) => void) => Promise<void>;
  /** Подтверждённое сообщение подменяет уже видимую директиву или потоковый бит без повторной анимации. */
  onMessageConfirmed?: (message: StoryMessage) => void;
  /** Директива не подтвердилась или сервер откатил ход — вернуть текст в поле. */
  onDirectiveLost?: (directive: string) => void;
}

const NETWORK_ERROR = "Не удалось получить ответ — проверьте соединение и попробуйте ещё раз";

/**
 * Генерация следующего бита: «Дальше»/директива и перегенерация последнего бита. Держит текст потока
 * (null — генерации нет), фазу фонового статуса перед битом (compacting — авто-сжатие) и флаг занятости.
 */
export function useStoryGeneration(
  storyId: number,
  { setMessages, reload, onMessageConfirmed, onDirectiveLost }: GenerationOptions,
) {
  const { showToast } = useToast();
  const [sending, setSending] = useState(false);
  // До userMessage показываем текст без id для перевода. Пустая строка — «Дальше», null — нет ожидающего хода.
  const [pendingDirective, setPendingDirective] = useState<string | null>(null);
  const [streamingText, setStreamingText] = useState<string | null>(null);
  const [statusPhase, setStatusPhase] = useState<string | null>(null);

  // Пересинхронизация после генерации. Поток снимаем в том же батче, что и новую ленту, — иначе лента
  // на миг укоротилась бы (скролл вверх) до прихода бита (скролл обратно вниз).
  const resync = useCallback(
    (onLoaded?: (messages: StoryMessage[]) => void) =>
      reload((messages) => {
        setStreamingText(null);
        setPendingDirective(null);
        if (messages) onLoaded?.(messages);
      }).catch((err) => {
        console.error("Failed to reload story", err);
        showToast({ type: "error", message: "Не удалось обновить историю" });
      }),
    [reload, showToast],
  );

  const run = useCallback(
    async (
      start: (events: StoryStreamEvents) => Promise<void>,
      onFail: (confirmedId: number | null) => Promise<void> | void,
    ) => {
      setSending(true);
      setStreamingText("");
      let confirmedId: number | null = null;
      let finished = false;
      // Пересинхронизацию дожидаемся до снятия sending: иначе новый ход, начатый пока reload в полёте,
      // получил бы поздний onApplied — тот оборвал бы его поток и затёр бы его директиву в ленте.
      let pending: Promise<void> | null = null;
      const fail = (message: string) => {
        if (finished) return;
        finished = true;
        setStatusPhase(null);
        setStreamingText(null);
        setPendingDirective(null);
        showToast({ type: "error", message });
        pending = Promise.resolve(onFail(confirmedId));
      };
      try {
        await start({
          onUserMessage: (msg) => {
            if (finished || confirmedId !== null) return;
            confirmedId = msg.id;
            if (msg.kind === "directive") onMessageConfirmed?.(msg);
            setPendingDirective(null);
            setMessages((prev) => [...prev, msg]);
          },
          onStatus: setStatusPhase,
          onToken: (text) => {
            setStatusPhase(null); // первый токен бита → фаза статуса (сжатие) завершена
            setStreamingText((prev) => (prev ?? "") + text);
          },
          onReset: () => setStreamingText(""), // ретрай на сервере: стираем плохой ответ
          onDone: (beat) => {
            finished = true;
            setStatusPhase(null);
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
    [setMessages, showToast, onMessageConfirmed, resync],
  );

  /** Пустая директива — «Дальше», иначе — режиссёрская директива. */
  const advance = useCallback(
    (directive: string) => {
      if (sending) return;
      setPendingDirective(directive);
      void run(
        (events) => advanceStory(storyId, directive, events),
        (confirmedId) => {
          if (confirmedId === null) {
            if (directive) onDirectiveLost?.(directive);
            return;
          }
          // При ошибке генерации сервер откатывает ход. При обрыве сети ход мог сохраниться.
          return resync((messages) => {
            if (directive && !messages.some((m) => m.id === confirmedId)) onDirectiveLost?.(directive);
          });
        },
      );
    },
    [sending, run, storyId, resync, onDirectiveLost],
  );

  const regenerate = useCallback(
    (beatId: number) => {
      if (sending) return;
      // Перегенерируемый бит убираем сразу — его место займёт потоковый. Вернётся новым вариантом после
      // генерации; при ошибке — reload вернёт исходный (сервер откатил курсор).
      setMessages((prev) => prev.filter((m) => m.id !== beatId));
      void run(
        (events) => regenerateBeat(storyId, beatId, events),
        () => resync(),
      );
    },
    [sending, run, storyId, setMessages, resync],
  );

  return { advance, regenerate, sending, pendingDirective, streamingText, statusPhase };
}
