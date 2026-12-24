import { ActionIcon, Popover, Text, UnstyledButton } from "@mantine/core";
import { ChevronRight, Info } from "lucide-react";
import { type ReactNode, useState } from "react";
import { estimateTokens } from "../../text/tokens";
import { PromptEditorOverlay } from "../PromptEditorOverlay";
import styles from "./PromptEditorField.module.css";

interface PromptFieldProps {
  header: string;
  hint?: string;
  placeholder?: string;
  value: string;
  disabled?: boolean;
  /** Для полей с общим точным счётчиком можно скрыть приблизительную оценку. */
  showTokenEstimate?: boolean;
  /** Родительское окно передаёт фокус и кнопку «Назад» редактору. */
  onOpenChange?: (open: boolean) => void;
  /** Сколько строк текста видно в превью. По умолчанию 4. */
  previewLines?: number;
  /** Действие над полем в конце строки заголовка (после счётчика токенов), например «очистить». */
  headerAction?: ReactNode;
}

type PromptEditorFieldProps = PromptFieldProps &
  ({ readOnly: true; onChange?: never } | { readOnly?: boolean; onChange: (value: string) => void });

/**
 * Поле длинного промпта: подпись (с подсказкой по тапу и счётчиком токенов) и превью текста, обрезанное
 * по строкам. Тап открывает редактор или, при readOnly, просмотр с копированием.
 */
export function PromptEditorField({
  header,
  hint,
  placeholder,
  value,
  onChange,
  readOnly = false,
  disabled = false,
  showTokenEstimate = true,
  onOpenChange,
  previewLines = 4,
  headerAction,
}: PromptEditorFieldProps) {
  const [open, setOpen] = useState(false);
  const toggle = (next: boolean) => {
    setOpen(next);
    onOpenChange?.(next);
  };
  const emptyView = readOnly && !value.trim();
  const save = (next: string) => {
    onChange?.(next);
    toggle(false);
  };

  return (
    <div>
      <div className={styles.label}>
        <Text fw={500} className={styles.labelText}>
          {header}
          {hint && (
            // Подсказка — по тапу, а не по наведению: на телефоне hover нет.
            <Popover width={280} position="bottom-start" withArrow shadow="md" trapFocus returnFocus>
              <Popover.Target>
                <ActionIcon variant="subtle" color="gray" size="xl" aria-label="Подсказка" className={styles.hintButton}>
                  <Info size={16} />
                </ActionIcon>
              </Popover.Target>
              {/* Escape закрывает подсказку, оставляя родительское окно открытым. */}
              <Popover.Dropdown data-mantine-stop-propagation="true">
                <Text size="sm">{hint}</Text>
              </Popover.Dropdown>
            </Popover>
          )}
        </Text>
        {showTokenEstimate && (
          <Text size="xs" c="dimmed" className={styles.tokens}>
            ~{estimateTokens(value)} токенов
          </Text>
        )}
        {headerAction}
      </div>

      <UnstyledButton
        className={styles.field}
        onClick={() => toggle(true)}
        disabled={disabled || emptyView}
        aria-label={`${header}: ${emptyView ? "пусто" : readOnly ? "просмотреть" : "редактировать"}`}
      >
        <Text size="sm" c={value ? undefined : "dimmed"} lineClamp={previewLines} className={styles.preview}>
          {emptyView ? "Не заполнено" : value || "Нажмите, чтобы заполнить"}
        </Text>
        {!emptyView && <ChevronRight size={18} className={styles.chevron} aria-hidden />}
      </UnstyledButton>

      <PromptEditorOverlay
        opened={open}
        title={header}
        placeholder={placeholder}
        value={value}
        onSave={readOnly ? undefined : save}
        onClose={() => toggle(false)}
      />
    </div>
  );
}
