import { expect, it, vi } from "vitest";
import { CompactionsService } from "./compactions.service.js";
import { validateMemory } from "./memory-patch.js";
const edit = { memory: "Saved", pinned: "Fixed", versionId: 4, pointId: 90 };
function setup() {
  const repo = { current: vi.fn(async () => ({ version: { id: 4, coveredThrough: 60 } })), save: vi.fn(), history: vi.fn() };
  const access = { requireRow: vi.fn(async () => ({ activeMessageId: 90 })) };
  return { repo, access, service: new CompactionsService(repo as never, access as never) };
}
it("редактирование сохраняет границу и предшественника", async () => {
  const { repo, service } = setup();
  await service.edit("user", 1, edit);
  expect(repo.save).toHaveBeenCalledWith("user", 1, 90, 4, edit, 60, "author");
});
it.each([{ versionId: null }, { pointId: 25 }, { memory: " text".repeat(4000) }])(
  "при конфликте или переполнении ничего не пишем",
  async (over) => {
    const { repo, service } = setup();
    await expect(service.edit("u", 1, { ...edit, ...over })).rejects.toThrow();
    expect(repo.save).not.toHaveBeenCalled();
  },
);
it("список версий только после проверки владельца", async () => {
  const { repo, access, service } = setup();
  access.requireRow.mockRejectedValueOnce(new Error("чужая история"));
  await expect(service.listActive("u", 1)).rejects.toThrow();
  expect(repo.history).not.toHaveBeenCalled();
});
it.each([3999, 4000, 4001])("общий бюджет %i", (tokens) => {
  const check = () => validateMemory({ memory: " word".repeat(tokens - 600), pinned: " pin".repeat(600) });
  if (tokens > 4000) expect(check).toThrow();
  else expect(check()).toBe(tokens);
});
