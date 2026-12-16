import type { CoauthorChat } from "@tg-rp-bot/shared";
import { countTokens } from "../../utils/tokens.js";
import type { StoredMessage } from "./state.js";

function messageTokens(message: StoredMessage): number {
  if (message.role === "tool") return countTokens(message.content);
  let tokens = countTokens(message.content ?? "");
  if ("toolCalls" in message) {
    for (const call of message.toolCalls) tokens += countTokens(call.function.name) + countTokens(call.function.arguments);
  }
  return tokens;
}

/**
 * Обрезает старую переписку под бюджет токенов. Режем только по границам ходов (ход = сообщение
 * пользователя и всё после него до следующего): так вызовы инструментов не отрываются от своих
 * результатов, а оставшаяся история всегда начинается с user — сразу после system. Последний ход остаётся целиком, даже если сам больше бюджета.
 * Сообщения до первого user (их быть не должно) отбрасываются по той же причине.
 */
export function trimHistory(
  messages: StoredMessage[],
  budget: number | null,
  /** Свой размер сообщения в токенах — для результатов, которые модели уходят не тем текстом, что хранится. */
  sizeOf?: (message: StoredMessage) => number | undefined,
): { history: StoredMessage[]; historyUsage: CoauthorChat["historyUsage"] } {
  const turns: StoredMessage[][] = [];
  for (const message of messages) {
    if (message.role === "user") turns.push([message]);
    else turns.at(-1)?.push(message);
  }

  const cost = (turn: StoredMessage[]) =>
    turn.reduce((sum, m) => sum + (sizeOf?.(m) ?? messageTokens(m)), 0);
  let used = 0;
  let start = turns.length;
  while (start > 0) {
    const tokens = cost(turns[start - 1]!);
    if (budget !== null && start < turns.length && used + tokens > budget) break;
    used += tokens;
    start--;
  }
  return {
    history: turns.slice(start).flat(),
    historyUsage: {
      used,
      limit: budget,
      omittedTurns: start,
      // В каждом раунде модели нужно только окно. Старые ходы считаем лишь для интерфейса.
      get total() {
        return turns.slice(0, start).reduce((sum, turn) => sum + cost(turn), used);
      },
    },
  };
}
