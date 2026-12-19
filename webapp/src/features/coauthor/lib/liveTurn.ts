import type { CoauthorLiveItem } from "@tg-rp-bot/shared";

/** ИИ занят чем-то, что уже видно на экране, — отдельный индикатор «думает» не нужен. */
export function liveShowsActivity(last: CoauthorLiveItem | undefined): boolean {
  if (!last) return false;
  return last.kind === "assistant" || last.steps.some((s) => s.status === "running");
}
