import { TextInput } from "@mantine/core";
import { useEffect, useState } from "react";
import { useToast } from "../../toast";
import { SettingsCard } from "../SettingsCard";

interface TitleFieldProps {
  /** Сохранённое название; null — вместо него показывается имя по умолчанию (placeholder). */
  title: string | null;
  /** Имя по умолчанию: персонаж чата, книга истории. */
  placeholder: string;
  description: string;
  ariaLabel: string;
}

interface RenameProps {
  /** Сохраняет название (пустая строка — сбросить) и возвращает сохранённое. */
  onRename: (title: string) => Promise<string | null>;
  onSaved?: (title: string | null) => void;
  errorMessage: string;
}

/** Название чата или истории: правится свободно, сохраняется при уходе с поля. */
export function TitleCard(props: TitleFieldProps & (RenameProps | { onCommit: (title: string) => void })) {
  const { title, placeholder, description, ariaLabel } = props;
  const { showToast } = useToast();
  const [saved, setSaved] = useState(title ?? "");
  const [draft, setDraft] = useState<string>();
  const queued = "onCommit" in props;
  const value = draft ?? title ?? "";

  // Подхватываем сохранённое название, когда запись загрузилась или переименована снаружи.
  useEffect(() => {
    if (queued) return;
    setSaved(title ?? "");
    setDraft(title ?? "");
  }, [title, queued]);

  const save = async () => {
    const next = value.trim();
    if (queued) {
      // Ответ предыдущего запроса не должен перезаписать новый черновик.
      setDraft(undefined);
      if (next !== (title ?? "")) props.onCommit(next);
      return;
    }
    if (next === saved) {
      setDraft(next);
      return;
    }
    try {
      const result = await props.onRename(next);
      setSaved(result ?? "");
      setDraft(result ?? "");
      props.onSaved?.(result);
    } catch (err) {
      // Возвращаем поле к сохранённому значению, чтобы оно не врало.
      console.error("Failed to rename", err);
      showToast({ type: "error", message: props.errorMessage });
      setDraft(saved);
    }
  };

  return (
    <SettingsCard title="Название">
      <TextInput
        aria-label={ariaLabel}
        description={description}
        placeholder={placeholder}
        value={value}
        onChange={(e) => setDraft(e.currentTarget.value)}
        onBlur={save}
      />
    </SettingsCard>
  );
}
