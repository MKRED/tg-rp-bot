import { Box, Button, Group, Loader, Switch, Text } from "@mantine/core";
import {
  MEMORY_LIMIT,
  MEMORY_PORTION,
  type CompactionAction,
  type MemoryState,
  type StoryMessage,
  type StorySettings,
  type StoryStats,
} from "@tg-rp-bot/shared";
import { BookOpen, Shrink } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ApiError } from "../../../../../shared/api/client";
import { SettingsCard } from "../../../../../shared/components/SettingsCard";
import { useToast } from "../../../../../shared/toast";
import { memoryApi } from "../../../api/compact-api";
import { MemoryEditor, coverage } from "./MemoryEditor";
import { LastCompactionActions } from "./LastCompactionActions";
import { ValueSlider } from "./ValueSlider";

const fmt = (v: number) => v.toLocaleString("ru-RU");
interface Props {
  storyId: number;
  messages: StoryMessage[];
  settings: StorySettings;
  stats: StoryStats;
  saving: boolean;
  onUpdate: (patch: Partial<StorySettings>) => void;
  onChanged: () => void;
}

export function StoryCompactCard({ storyId, messages, settings, stats, saving, onUpdate, onChanged }: Props) {
  const { showToast } = useToast();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<"compact" | "changeLast" | null>(null);
  const busy = pending !== null;
  const compacting = pending === "compact";
  const [attempt, retry] = useState(0);
  const [state, setState] = useState<MemoryState | null>();
  const current = state?.versions[0];
  const beats = useMemo(() => new Map(messages.filter((m) => m.kind === "beat").map((m, i) => [m.id, i + 1])), [messages]);
  const enabled = settings.compactEnabled && stats.compactAvailable;
  const portion = settings.compactPortion;
  const count = useCallback((draft: Parameters<typeof memoryApi.count>[1]) => memoryApi.count(storyId, draft), [storyId]);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    setState(undefined);
    memoryApi
      .load(storyId)
      .then((data) => {
        if (active) setState(data);
      })
      .catch(() => {
        if (active) setState(null);
      });
    return () => {
      active = false;
    };
  }, [storyId, enabled, attempt]);
  const refreshMemory = () => {
    retry((v) => v + 1);
    onChanged();
  };
  const compact = async () => {
    if (!state || busy) return;
    if (saving) {
      showToast({ type: "info", message: "Дождитесь сохранения настроек истории." });
      return;
    }
    setPending("compact");
    try {
      await memoryApi.compact(storyId, state.pointId, current?.id ?? null);
      refreshMemory();
      showToast({ type: "success", message: "Память обновлена" });
    } catch (e) {
      const conflict = e instanceof ApiError && e.status === 409;
      if (conflict) refreshMemory();
      showToast({ type: conflict ? "info" : "error", message: e instanceof Error ? e.message : "Не удалось сжать историю" });
    } finally {
      setPending(null);
    }
  };
  const changeLast = async (action: CompactionAction) => {
    if (!state || !current || busy || saving) return;
    setPending("changeLast");
    try {
      const saved = await memoryApi.changeLast(storyId, action, state.pointId, current.id);
      setState({ ...state, versions: [saved, ...state.versions] });
      onChanged();
      showToast({ type: "success", message: action === "undo" ? "Сжатие удалено" : "Сжатие перегенерировано" });
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) refreshMemory();
      showToast({ type: "error", message: e instanceof Error ? e.message : "Не удалось изменить сжатие" });
    } finally {
      setPending(null);
    }
  };
  return (
    <SettingsCard title="Сжатие истории">
      <Switch
        label="Сжатие истории"
        description="Заменять ранние сцены памятью этой ветки. Оригиналы сохранятся."
        checked={enabled}
        disabled={!stats.compactAvailable || busy}
        onChange={(e) => onUpdate({ compactEnabled: e.currentTarget.checked })}
      />
      {!stats.compactAvailable && (
        <Text size="sm" c="dimmed">
          Включите «Долгосрочную память» в порядке промптов шаблона.
        </Text>
      )}
      {enabled && (
        <>
          <Switch
            label="Авто-сжатие"
            description={
              stats.contextLimit == null
                ? "Задайте размер контекста в пресете."
                : "При заполнении окна обрабатывать одну порцию за нажатие."
            }
            checked={stats.contextLimit != null && settings.compactAutoEnabled}
            disabled={busy || stats.contextLimit == null}
            onChange={(e) => onUpdate({ compactAutoEnabled: e.currentTarget.checked })}
          />
          <ValueSlider
            label="Размер порции"
            disabled={busy}
            hint={`Для сжатия нужно от ${fmt(portion * 2)} токенов живой истории. Сейчас ${fmt(stats.tokensLive)}.`}
            value={portion}
            min={MEMORY_PORTION.min}
            max={MEMORY_PORTION.max}
            step={MEMORY_PORTION.step}
            format={(v) => fmt(v) + " ток."}
            onCommit={(compactPortion) => onUpdate({ compactPortion })}
          />
          {!stats.compactReady && stats.tokensLive >= portion * 2 && (
            <Text size="sm" c="dimmed">
              Нужна граница между целыми битами, чтобы сохранить ещё одну порцию.
            </Text>
          )}
          <Button
            variant="light"
            leftSection={<Shrink size={18} />}
            loading={compacting}
            aria-busy={compacting}
            aria-disabled={saving || undefined}
            disabled={busy || !state || state.pointId !== messages.at(-1)?.id || !stats.compactReady}
            onClick={compact}
          >
            Сжать сейчас
          </Button>
          {state === undefined ? (
            <Loader size="sm" />
          ) : state && state.pointId !== messages.at(-1)?.id ? (
            <Text size="sm" c="dimmed">
              Активная ветка изменилась. Заново откройте настройки истории.
            </Text>
          ) : state === null ? (
            <Button variant="default" onClick={() => retry((v) => v + 1)}>
              Загрузить память повторно
            </Button>
          ) : (
            <>
              <LastCompactionActions busy={busy} saving={saving} versions={state.versions} beats={beats} onAction={changeLast} />
              <Box style={{ borderTop: "1px solid var(--app-color-divider)" }} pt="md">
                <Group justify="space-between" gap={4}>
                  <Text fw={500}>Долгосрочная память</Text>
                  <Text size="xs" c="dimmed">
                    {fmt(current?.tokens ?? 0)} / {fmt(MEMORY_LIMIT)}
                  </Text>
                </Group>
                <Text size="xs" c="dimmed">
                  {coverage(current, beats)}
                </Text>
                <Text size="sm" c="dimmed" mt={6} lineClamp={2} style={{ overflowWrap: "anywhere" }}>
                  {current?.memory || current?.pinned || "Можно заполнить до первого сжатия."}
                </Text>
              </Box>
              <Button variant="default" disabled={busy} leftSection={<BookOpen size={18} />} onClick={() => setOpen(true)}>
                Открыть память
              </Button>
              {open && (
                <MemoryEditor
                  versions={state.versions}
                  beats={beats}
                  onCount={count}
                  onClose={() => setOpen(false)}
                  onSave={async (fields) => {
                    const saved = await memoryApi.save(storyId, {
                      ...fields,
                      versionId: current?.id ?? null,
                      pointId: state.pointId,
                    });
                    setState({ ...state, versions: [saved, ...state.versions] });
                    onChanged();
                  }}
                />
              )}
            </>
          )}
        </>
      )}
    </SettingsCard>
  );
}
