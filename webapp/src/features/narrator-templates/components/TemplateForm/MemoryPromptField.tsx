import { DEFAULT_MEMORY_PROMPT } from "@tg-rp-bot/shared";
import { Button } from "@mantine/core";
import { PromptEditorField } from "../../../../shared/components/PromptEditorField";

export function MemoryPromptField({ value, onChange }: { value: string; onChange: (text: string) => void }) {
  return (
    <>
      <PromptEditorField
        header="Обновление памяти"
        hint="Одна инструкция для пустой и заполненной памяти. Вместо {{memoryBudget}} подставляется лимит основного текста за вычетом закреплений. Пустое поле возвращает исходный промпт."
        placeholder="Используется встроенная инструкция на английском"
        value={value}
        onChange={onChange}
      />
      <Button variant="subtle" px="xs" disabled={value === DEFAULT_MEMORY_PROMPT} onClick={() => onChange(DEFAULT_MEMORY_PROMPT)}>
        Вернуть исходный промпт
      </Button>
    </>
  );
}
