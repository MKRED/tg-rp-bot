import { ActionIcon, Box, Button, Flex, Group, Menu, Modal, Stack, Text, Title } from "@mantine/core";
import { lastCompaction, type MemoryVersion, type CompactionAction } from "@tg-rp-bot/shared";
import { Ellipsis, RefreshCw, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { pushBackInterceptor } from "../../../../../shared/telegram/backInterceptor";

interface Props {
  versions: MemoryVersion[];
  beats: Map<number, number>;
  busy: boolean;
  saving: boolean;
  onAction: (action: CompactionAction) => Promise<void>;
}

export function lastRange(versions: MemoryVersion[], beats: Map<number, number>) {
  const last = lastCompaction(versions);
  if (!last) return null;
  const before = last.base?.coveredThrough;
  const prev = before == null ? 0 : beats.get(before);
  const end = beats.get(last.through);
  if (prev == null || end == null || prev >= end) return null;
  return { label: prev + 1 === end ? `Бит ${end}` : `Биты ${prev + 1}–${end}`, edited: last.edited };
}

export function LastCompactionActions({ versions, beats, busy, saving, onAction }: Props) {
  const range = lastRange(versions, beats);
  const [action, setAction] = useState<CompactionAction | null>(null);
  const undo = action === "undo";
  const close = useCallback(() => {
    if (!busy) setAction(null);
  }, [busy]);
  useEffect(() => {
    if (action) return pushBackInterceptor(close);
  }, [action, close]);
  if (!range) return null;
  const submit = async () => {
    if (!action || busy) return;
    try {
      await onAction(action);
    } finally {
      setAction(null);
    }
  };
  return (
    <>
      <Group gap="xs" wrap="nowrap" justify="space-between">
        <Box>
          <Text fw={500}>Последнее сжатие</Text>
          <Text size="sm" c="dimmed">
            {range.label}
          </Text>
        </Box>
        <Menu position="bottom-end" shadow="md" width={230}>
          <Menu.Target>
            <ActionIcon variant="subtle" color="gray" size="xl" disabled={busy} aria-label="Действия с последним сжатием">
              <Ellipsis size={22} />
            </ActionIcon>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item mih={44} leftSection={<RefreshCw size={18} />} disabled={busy || saving} onClick={() => setAction("regenerate")}>
              Перегенерировать
            </Menu.Item>
            <Menu.Item mih={44} leftSection={<Trash2 size={18} />} color="red" disabled={busy || saving} onClick={() => setAction("undo")}>
              Удалить сжатие
            </Menu.Item>
          </Menu.Dropdown>
        </Menu>
      </Group>
      {action && (
        <Modal
          opened
          centered
          size="sm"
          onClose={close}
          closeOnEscape={!busy}
          closeOnClickOutside={!busy}
          withCloseButton={false}
          title={<Title order={4}>{undo ? "Удалить последнее сжатие?" : "Перегенерировать сжатие?"}</Title>}
        >
          <Stack gap="md">
            <Text>
              {undo
                ? `Вернём ${range.label.toLowerCase()} в живую историю и восстановим память до этого сжатия.`
                : `Рассказчик заново сожмёт ${range.label.toLowerCase()} с текущими настройками. За основу возьмёт память до этого сжатия.`}
            </Text>
            {range.edited && (
              <Text fw={500} size="sm">
                Вы меняли текст памяти после сжатия. Эти правки останутся только в «Версиях».
              </Text>
            )}
            <Text size="sm" c="dimmed">
              Закрепления и готовые ветки сохранятся.{!range.edited && " Прежний текст останется в «Версиях»."}
            </Text>
            <Flex direction={{ base: "column-reverse", xs: "row" }} gap="xs" justify="flex-end">
              <Button variant="default" data-autofocus disabled={busy} onClick={close}>
                Отмена
              </Button>
              <Button loading={busy} color={undo ? "red" : undefined} onClick={submit}>
                {undo ? "Удалить" : "Перегенерировать"}
              </Button>
            </Flex>
          </Stack>
        </Modal>
      )}
    </>
  );
}
