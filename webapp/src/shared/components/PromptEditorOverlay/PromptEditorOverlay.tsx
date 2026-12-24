import { ActionIcon, CopyButton, Modal, Text } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { Check, Copy, X } from "lucide-react";
import { useEffect } from "react";
import { pushBackInterceptor } from "../../telegram/backInterceptor";
import { PromptEditorBody } from "./PromptEditorBody";
import styles from "./PromptEditorOverlay.module.css";

interface PromptEditorOverlayProps {
  opened: boolean;
  title: string;
  saving?: boolean;
  placeholder?: string;
  value: string;
  /** Без обработчика сохранения доступны только чтение и копирование. */
  onSave?: (value: string) => void;
  /** Закрыть без сохранения — зовётся уже после подтверждения, если текст правили. */
  onClose: () => void;
}

// Брейкпоинт sm Mantine (48em) — граница «телефон / широкий экран», как в ResponsiveSheet.
const WIDE_QUERY = "(min-width: 48em)";

/**
 * Полноэкранный редактор длинного текста (промпт, премиза, бит истории). На телефоне — на весь экран,
 * на широком — большое окно по центру, чтобы строки не растягивались на весь монитор.
 *
 * При каждом открытии редактор начинает с актуального `value` и подтверждает отмену правок.
 * Если onSave не задан, открывается просмотр без поля ввода и истории правок.
 */
export function PromptEditorOverlay({ opened, title, saving = false, placeholder, value, onSave, onClose }: PromptEditorOverlayProps) {
  const wide = useMediaQuery(WIDE_QUERY, false, { getInitialValueInEffect: false });
  const readOnly = !onSave;
  useEffect(() => {
    if (readOnly && opened) return pushBackInterceptor(onClose);
  }, [readOnly, opened, onClose]);

  return (
    <Modal.Root
      opened={opened}
      onClose={onClose}
      fullScreen={!wide}
      size="48rem"
      centered
      closeOnEscape={readOnly}
      closeOnClickOutside={readOnly}
      // classNames, а не className у Modal.Content: тот уходит и на обёртку-центровщик (inner).
      classNames={{ content: styles.content }}
    >
      <Modal.Overlay />
      <Modal.Content aria-label={title}>
        {onSave ? (
          <PromptEditorBody
            title={title}
            saving={saving}
            placeholder={placeholder}
            value={value}
            opened={opened}
            onSave={onSave}
            onCancel={onClose}
          />
        ) : (
          <PromptViewer title={title} value={value} onClose={onClose} />
        )}
      </Modal.Content>
    </Modal.Root>
  );
}

function PromptViewer({ title, value, onClose }: Pick<PromptEditorOverlayProps, "title" | "value" | "onClose">) {
  return (
    <div className={styles.body}>
      <div className={styles.header}>
        <div className={styles.readerTitle}>
          <Text fw={600}>{title}</Text>
          <Text size="xs" c="dimmed">
            Только просмотр
          </Text>
        </div>
        <CopyButton value={value}>
          {({ copied, copy }) => (
            <ActionIcon
              variant="subtle"
              color={copied ? "teal" : "gray"}
              size="xl"
              onClick={copy}
              aria-label={copied ? "Скопировано" : "Скопировать текст"}
            >
              {copied ? <Check size={20} /> : <Copy size={20} />}
            </ActionIcon>
          )}
        </CopyButton>
        <ActionIcon variant="subtle" color="gray" size="xl" onClick={onClose} aria-label="Закрыть просмотр">
          <X size={22} />
        </ActionIcon>
      </div>
      <div className={styles.reader} role="region" aria-label={title} tabIndex={0} data-autofocus>
        {value}
      </div>
    </div>
  );
}
