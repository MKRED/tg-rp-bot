import { describe, expect, it } from "vitest";
import type { StoredMessage } from "./state.js";
import { trimHistory } from "./trim.js";

const user = (content: string): StoredMessage => ({ role: "user", content });
const assistant = (content: string): StoredMessage => ({ role: "assistant", content });
const call = (id: string, args: string): StoredMessage => ({
  role: "assistant",
  content: null,
  toolCalls: [{ id, type: "function", function: { name: "edit_block", arguments: args } }],
});
const result = (id: string): StoredMessage => ({ role: "tool", toolCallId: id, content: "{}" });

describe("trimHistory", () => {
  it("показывает ноль в пустом чате и сохраняет ход ровно на границе", () => {
    expect(trimHistory([], 10).historyUsage).toEqual({ total: 0, used: 0, limit: 10, omittedTurns: 0 });
    const history = [user("a"), assistant("b"), user("c")];
    expect(trimHistory(history, 3).historyUsage).toEqual({ total: 3, used: 3, limit: 3, omittedTurns: 0 });
  });

  it("считает все ходы, но не перескакивает через большой ход", () => {
    const history = [user("a"), user("bbb"), user("c")];
    const size = (m: StoredMessage) => m.content!.length;
    expect(trimHistory(history, 2, size).historyUsage).toEqual({ total: 5, used: 1, limit: 2, omittedTurns: 2 });
    expect(trimHistory(history, null, size).historyUsage).toEqual({ total: 5, used: 5, limit: null, omittedTurns: 0 });
  });

  it("оставляет всё, что влезает в бюджет", () => {
    const history = [user("a"), assistant("b"), user("c"), assistant("d")];
    expect(trimHistory(history, 1000).history).toEqual(history);
  });

  it("режет старые ходы целиком, история начинается с user", () => {
    const long = "word ".repeat(200);
    const history = [user(long), call("c1", long), result("c1"), assistant(long), user("new"), assistant("ok")];
    const trimmed = trimHistory(history, 50);
    expect(trimmed.historyUsage).toMatchObject({ used: 2, limit: 50, omittedTurns: 1 });
    expect(trimmed.history).toEqual([user("new"), assistant("ok")]);
  });

  it("последний ход остаётся, даже если он больше бюджета", () => {
    const long = "word ".repeat(500);
    const history = [user("old"), assistant("x"), user(long), call("c1", long), result("c1")];
    const trimmed = trimHistory(history, 10);
    expect(trimmed.historyUsage.used).toBeGreaterThan(10);
    expect(trimmed.historyUsage.omittedTurns).toBe(1);
    expect(trimmed.history[0]).toEqual(user(long));
    expect(trimmed.history).toHaveLength(3);
  });

  it("выбрасывает сообщения до первого user", () => {
    expect(trimHistory([assistant("orphan"), user("hi")], 1000).history).toEqual([user("hi")]);
  });
});
