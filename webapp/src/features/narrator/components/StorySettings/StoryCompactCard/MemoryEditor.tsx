import { Box, Button, CopyButton, Modal, Progress, Select, Stack, Tabs, Text, Title } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { MEMORY_LIMIT, type MemoryVersion, type StoryMemory } from "@tg-rp-bot/shared";
import { BookOpen, Check, Copy, History } from "lucide-react";
import { useEffect, useState } from "react";
import { PromptEditorField } from "../../../../../shared/components/PromptEditorField";
import { pluralRu } from "../../../../../shared/text/pluralRu";
import { confirmAction } from "../../../../../shared/telegram/confirm";
import { pushBackInterceptor } from "../../../../../shared/telegram/backInterceptor";

const sourceLabel = {
  author: "Правка автора",
  model: "Сжатие",
  regenerate: "Перегенерация",
  undo: "Удаление сжатия",
};
const fmt = (n: number) => n.toLocaleString("ru-RU");

export function coverage(version: MemoryVersion | undefined, beats: Map<number, number>) {
  if (!version?.coveredThrough) return "До первого сжатия";
  const through = beats.get(version.coveredThrough);
  return through === 1 ? "Бит 1" : through ? `Биты 1–${through}` : "Обновите историю";
}
function date(version: MemoryVersion, compact = false) {
  return new Date(version.createdAt).toLocaleString("ru-RU", {
    day: "numeric",
    month: compact ? "2-digit" : "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

interface Props {
  versions: MemoryVersion[];
  beats: Map<number, number>;
  onCount: (draft: StoryMemory) => Promise<number>;
  onSave: (draft: StoryMemory) => Promise<void>;
  onClose: () => void;
}

export function MemoryEditor({ versions, beats, onCount, onSave, onClose }: Props) {
  const phone = useMediaQuery("(max-width: 48em)", true, { getInitialValueInEffect: false });
  const current = versions[0];
  const [draft, setDraft] = useState({ memory: current?.memory ?? "", pinned: current?.pinned ?? "" });
  const [index, select] = useState(0);
  const [count, setCount] = useState<number | null>(current?.tokens ?? 0);
  const [error, setError] = useState("");
  const [countAttempt, setCountAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [promptOpen, setPromptOpen] = useState(false);
  const dirty = draft.memory !== (current?.memory ?? "") || draft.pinned !== (current?.pinned ?? "");
  const past = index !== 0;
  const version = versions[index];
  const value = past && version ? version : draft;
  const tokens = past && version ? version.tokens : count;
  const countFailed = !past && tokens === null && !!error;
  const emptyVersion = past && !value.memory.trim() && !value.pinned.trim();
  const versionHint = emptyVersion ? "В этой версии оба поля пусты." : "Эту версию можно просмотреть и скопировать.";
  const options = versions
    .slice(1)
    .map((v, i) => ({ value: String(i + 1), label: `№ ${versions.length - i - 1} · ${date(v, true)}` }));
  const update = (changes: Partial<StoryMemory>) => {
    setCount(null);
    setError("");
    setDraft({ ...draft, ...changes });
  };
  useEffect(() => {
    if (!dirty) {
      setCount(current?.tokens ?? 0);
      return;
    }
    let valid = true;
    const timeout = setTimeout(() => {
      onCount(draft)
        .then((n) => {
          if (valid) setCount(n);
        })
        .catch(() => {
          if (valid) setError("Не удалось посчитать токены. Проверьте соединение.");
        });
    }, 300);
    return () => {
      valid = false;
      clearTimeout(timeout);
    };
  }, [draft, dirty, current, onCount, countAttempt]);

  const close = async () => {
    if (saving) return;
    if (
      !dirty ||
      (await confirmAction("Несохранённые изменения будут потеряны.", { title: "Закрыть память?", confirmText: "Закрыть" }))
    )
      onClose();
  };
  useEffect(() => {
    if (!promptOpen) return pushBackInterceptor(() => void close());
  });
  const save = async () => {
    setSaving(true);
    try {
      await onSave(draft);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось сохранить память");
      setSaving(false);
    }
  };

  return (
    <Modal
      opened
      onClose={close}
      fullScreen={phone}
      closeOnEscape={!promptOpen}
      closeOnClickOutside={!promptOpen}
      trapFocus={!promptOpen}
      size="lg"
      title={<Title order={4}>Долгосрочная память</Title>}
      closeButtonProps={{ "aria-label": "Закрыть память", size: 44 }}
    >
      <Stack gap="md">
        <Tabs value={past ? "versions" : "edit"} onChange={(tab) => select(tab === "versions" ? 1 : 0)}>
          <Tabs.List grow>
            <Tabs.Tab h={44} value="edit" leftSection={<BookOpen size={16} />}>
              Текущая
            </Tabs.Tab>
            <Tabs.Tab h={44} value="versions" disabled={!options.length || saving} leftSection={<History size={16} />}>
              Версии
            </Tabs.Tab>
          </Tabs.List>
        </Tabs>
        {past && (
          <Select
            aria-label="Прежняя версия памяти"
            allowDeselect={false}
            data={options}
            value={String(index)}
            onChange={(v) => v && select(Number(v))}
            renderOption={({ option }) => {
              const v = versions[Number(option.value)]!;
              return (
                <Box>
                  <Text size="sm" fw={500}>
                    № {versions.length - Number(option.value)} · {coverage(v, beats)} · {sourceLabel[v.source]}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {date(v)}
                  </Text>
                </Box>
              );
            }}
          />
        )}
        <Box>
          <Text fw={500} size="sm">
            {coverage(version, beats)}
            {version && (past ? ` · ${sourceLabel[version.source]}` : ` · ${date(version)}`)}
          </Text>
          <Text size="sm" c="dimmed" mt={4}>
            {past
              ? versionHint
              : "Изменения действуют для новых продолжений из этой точки. Готовые ветки сохранят свою память."}
          </Text>
        </Box>
        <PromptEditorField
          header="Память"
          hint={past ? undefined : "Рассказчик обновляет этот текст при сжатии."}
          placeholder="Важные события и детали истории"
          value={value.memory}
          readOnly={past}
          disabled={saving}
          showTokenEstimate={false}
          onOpenChange={setPromptOpen}
          onChange={(memory) => update({ memory })}
        />
        <PromptEditorField
          header="Закреплено автором"
          hint={past ? undefined : "Необязательно. Рассказчик оставит этот текст без изменений."}
          placeholder="Что должно остаться без изменений"
          value={value.pinned}
          readOnly={past}
          disabled={saving}
          showTokenEstimate={false}
          onOpenChange={setPromptOpen}
          onChange={(pinned) => update({ pinned })}
        />
        <Box>
          <Text ta="right" mb={6} size="xs" c={tokens != null && tokens > MEMORY_LIMIT ? "red" : "dimmed"} aria-live="polite">
            {tokens === null ? (countFailed ? "Подсчёт недоступен" : "Подсчёт…") : `${fmt(tokens)} / ${fmt(MEMORY_LIMIT)} токенов`}
          </Text>
          <Progress
            aria-label="Заполнение памяти"
            value={Math.min(100, (100 * (tokens ?? 0)) / MEMORY_LIMIT)}
            color={tokens != null && tokens > MEMORY_LIMIT ? "red" : undefined}
            size="xs"
          />
        </Box>
        {!past && tokens != null && tokens > MEMORY_LIMIT && (
          <Text size="sm" c="red" role="alert">
            Сократите текст на {fmt(tokens - MEMORY_LIMIT)} {pluralRu(tokens - MEMORY_LIMIT, ["токен", "токена", "токенов"])}.
          </Text>
        )}
        {!past && error && (
          <Text size="sm" c="red" role="alert">
            {error}
          </Text>
        )}
        {past ? (
          <CopyButton value={[value.memory, value.pinned].filter(Boolean).join("\n\n")}>
            {({ copied, copy }) => (
              <Button
                variant="light"
                disabled={emptyVersion}
                onClick={copy}
                leftSection={copied ? <Check size={18} /> : <Copy size={18} />}
              >
                {copied ? "Скопировано" : "Копировать версию"}
              </Button>
            )}
          </CopyButton>
        ) : countFailed ? (
          <Button
            variant="default"
            onClick={() => {
              setError("");
              setCountAttempt((n) => n + 1);
            }}
          >
            Повторить подсчёт
          </Button>
        ) : (
          <Button disabled={tokens == null || tokens > MEMORY_LIMIT || !dirty} loading={saving} onClick={save}>
            Сохранить
          </Button>
        )}
      </Stack>
    </Modal>
  );
}
