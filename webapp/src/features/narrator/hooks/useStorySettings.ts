import { MEMORY_PORTION } from "@tg-rp-bot/shared";
import { useCallback, useEffect, useState } from "react";
import { getStorySettings, updateStorySettings } from "../api/settings-api";
import type { StorySettings } from "../types/story";

const DEFAULT_SETTINGS: StorySettings = {
  translateEnabled: false,
  translateTargetLang: "ru",
  translateScope: "assistant",
  autoTranslateScope: "none",
  translateMethod: "google",
  compactEnabled: false,
  compactAutoEnabled: false,
  compactPortion: MEMORY_PORTION.initial,
  quickRollbackEnabled: false,
  editEnabled: false,
};

/** Здесь храним подтверждённые настройки. Очередью изменений управляет экран настроек. */
export function useStorySettings(storyId: number) {
  const [settings, setSettings] = useState<StorySettings>(DEFAULT_SETTINGS);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    getStorySettings(storyId)
      .then((result) => {
        if (active) setSettings(result);
      })
      .catch((err) => console.error("Failed to load story settings", err))
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [storyId]);

  const save = useCallback(async (patch: Partial<StorySettings>) => {
    setSettings(await updateStorySettings(storyId, patch));
  }, [storyId]);

  return { settings, loading, save };
}
