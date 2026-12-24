import { Button, Text, UnstyledButton } from "@mantine/core";
import { ChevronDown } from "lucide-react";
import styles from "./PromptEditorOverlay.module.css";

interface PromptEditorHeaderProps {
  title: string;
  saving?: boolean;
  dirty: boolean;
  toolbarVisible: boolean;
  onToggleToolbar: () => void;
  onDiscard: () => void;
  onSave: () => void;
}

/** Шапка редактора: Отмена / заголовок (тап раскрывает панель инструментов) / Готово. */
export function PromptEditorHeader({
  title,
  saving,
  dirty,
  toolbarVisible,
  onToggleToolbar,
  onDiscard,
  onSave,
}: PromptEditorHeaderProps) {
  return (
    <div className={styles.header}>
      <Button className={styles.headerButton} disabled={saving} variant="subtle" color="gray" onClick={onDiscard} flex="none">
        Отмена
      </Button>
      <UnstyledButton
        className={styles.titleToggle}
        onClick={onToggleToolbar}
        aria-expanded={toolbarVisible}
        aria-label={toolbarVisible ? "Скрыть инструменты" : "Показать инструменты"}
      >
        <Text fw={600} lineClamp={2} className={styles.title}>
          {title}
        </Text>
        {/* Шеврон подсказывает, что заголовок нажимается; поворот — что панель открыта. */}
        <ChevronDown size={16} className={styles.chevron} data-open={toolbarVisible || undefined} aria-hidden />
      </UnstyledButton>
      <Button className={styles.headerButton} loading={saving} disabled={!dirty} onClick={onSave} flex="none">
        Готово
      </Button>
    </div>
  );
}
