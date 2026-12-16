import { DEFAULT_COAUTHOR_SYSTEM_PROMPT } from "@tg-rp-bot/shared";
import { describe, expect, it } from "vitest";
import { buildSystemPrompt } from "./prompt.js";

const limits = { maxRounds: 8, maxEdits: 5, maxQuestions: 2 };

describe("buildSystemPrompt", () => {
  it("пустой свой промпт — стандартный, протокол и лимиты дописываются всегда", () => {
    expect(buildSystemPrompt("  ", limits)).toContain(DEFAULT_COAUTHOR_SYSTEM_PROMPT);
    const custom = buildSystemPrompt("Write in Russian.", limits);
    expect(custom.startsWith("Write in Russian.")).toBe(true);
    expect(custom).toContain("apply_patch");
    expect(custom).toContain("get_card(card_id)");
    // Механика и лимиты — всегда; правила поведения — только в редактируемой части, пользователь их меняет.
    expect(custom).not.toContain("a ceiling, not a target");
    expect(custom).not.toContain("short message");
    expect(custom).not.toContain("the most important");
    expect(DEFAULT_COAUTHOR_SYSTEM_PROMPT).toContain("a ceiling, not a target");
    expect(custom).not.toContain("explicitly allowed");
    expect(buildSystemPrompt("", limits)).toContain("Write only what the user explicitly allowed");
    expect(custom).toContain("up to 5 successful block edits");
  });

  it("замена пользовательской части сохраняет тот же протокол и лимиты в том же порядке", () => {
    const standard = buildSystemPrompt("", limits);
    const suffix = standard.slice(DEFAULT_COAUTHOR_SYSTEM_PROMPT.length);
    expect(suffix.startsWith("\n\n## How the workshop works")).toBe(true);
    expect(buildSystemPrompt("  Ask about every detail.  ", limits)).toBe("Ask about every detail." + suffix);
    const [protocol, budget] = suffix.split("\n\n## Limits\n");
    expect(protocol).toContain("next round");
    expect(protocol).toContain("entire patch is rejected");
    expect(budget).toContain("2 ask_user calls");
    expect(budget).toContain("8 model calls per run");
    expect(budget).toContain("rounds_left counts remaining model calls with tools");
    expect(budget).toContain("resets the model call budget");
  });
});
