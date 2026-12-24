/**
 * События SSE-стрима генерации (RP-чат и narrator). Поток — ответ на POST, кадры
 * «event: <name>\ndata: <json>\n\n»; data всегда JSON-объект.
 *   token       — очередной кусок текста ({ text });
 *   reset       — сервер ретраит пустой/отказной ответ: стереть показанный текст ({});
 *   userMessage — сохранённая реплика игрока (сообщение целиком);
 *   status      — фаза narrator ({ phase: "compacting", steps } — оценка до сжатия)
 *   compacted   — одна порция обработана ({ remaining, message }), поток завершён без хода
 *   historyTrimmed — предупреждение об обрезке истории ({ message }), генерация продолжается
 *   step        — шаг хода соавтора (CoauthorStepEvent);
 *   ping        — соавтор: поток жив, пока модель молча думает ({});
 *   done        — готовый результат (сообщение/вариант), конец потока;
 *   error       — ошибка генерации ({ message } — текст готов к показу), конец потока.
 */
export const SSE_EVENTS = {
  compacted: "compacted",
  historyTrimmed: "historyTrimmed",
  token: "token",
  reset: "reset",
  userMessage: "userMessage",
  status: "status",
  step: "step",
  ping: "ping",
  done: "done",
  error: "error",
} as const;
export type SseEventName = (typeof SSE_EVENTS)[keyof typeof SSE_EVENTS];

export interface SseTokenData {
  text: string;
}

export interface SseErrorData {
  message: string;
}
