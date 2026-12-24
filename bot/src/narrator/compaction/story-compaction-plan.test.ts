import { expect, it } from "vitest";
import {
  inputBudget,
  estimateAutoSteps,
  planStoryCompaction,
  selectPortion,
  withTurn,
  promptTokens,
} from "./story-compaction-plan.js";
import { buildStoryCompletion, type StoryContext } from "../generation/story-completion.js";
const ctx = {
  story: {
    premise: "",
    messages: [1, 2, 3, 4].map((id) => ({ id, content: " word".repeat(5000), role: "assistant", kind: "beat" })),
  },
  settings: { compactEnabled: true, compactAutoEnabled: true, compactPortion: 10000 },
  preset: { contextSize: 32000, maxTokens: 2048 },
  entries: [],
  memory: null,
  template: null,
} as unknown as StoryContext;
it.each([
  [19999, 0],
  [20000, 9800],
  [20001, 9800],
  [21000, 9800],
])("границы при %i токенах", (total, covered) => {
  expect(selectPortion([9800, 500, total - 10300], [true, true, true], 10000).covered).toBe(covered);
});
it("не режет биты, не заканчивает на директиве", () => {
  expect(selectPortion([9900, 100, 350, 12000], [true, false, true, true], 10000).end).toBe(1);
  expect(selectPortion([20000], [true], 10000).end).toBe(0);
});
it("порог зависит от резерва, ручная порция не зависит от окна", () => {
  expect(inputBudget(ctx)).toBe(29952);
  expect(estimateAutoSteps(ctx, 29951)).toBe(0);
  expect(estimateAutoSteps(ctx, 29952)).toBe(1);
  expect(estimateAutoSteps(ctx, 29953)).toBe(1);
  expect(estimateAutoSteps(ctx, 80000)).toBe(1); // В живой истории хватит только на один шаг.
  expect(planStoryCompaction(ctx).segment.map((m) => m.id)).toEqual([1, 2]);
  expect(estimateAutoSteps({ ...ctx, preset: null }, 100000)).toBe(0);
  expect(planStoryCompaction({ ...ctx, preset: null }).ready).toBe(true);
});
it("черновик меняет книгу, сохраняет размер живой истории и исходный путь", () => {
  const data = {
    ...ctx,
    entries: [{ text: " dragon".repeat(12000), activation: "keyword", keywords: ["дракон"], keywordDepth: 1 }],
  } as StoryContext;
  for (const directive of ["рыцарь", "дракон", "рыцарь"]) {
    const turn = withTurn(data, directive);
    expect(estimateAutoSteps(data, promptTokens(buildStoryCompletion(turn, { trim: false }).msgs))).toBe(
      directive === "дракон" ? 1 : 0,
    );
    expect(planStoryCompaction(turn).total).toBe(planStoryCompaction(data).total);
    expect(data.story.messages).toHaveLength(4);
  }
});
