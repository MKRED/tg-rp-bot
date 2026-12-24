import { DEFAULT_MEMORY_PROMPT, MEMORY_LIMIT } from "@tg-rp-bot/shared";
import { Accordion, Button, Text } from "@mantine/core";
import { PromptEditorField } from "../../../../shared/components/PromptEditorField";

export function MemoryPromptField({ value, onChange }: { value: string; onChange: (text: string) => void }) {
  return (
    <>
      {" "}
      <PromptEditorField
        header="Обновление памяти"
        hint="Одна инструкция для пустой и заполненной памяти. Вместо {{memoryBudget}} подставляется лимит основного текста за вычетом закреплений. Пустое поле возвращает исходный промпт."
        placeholder="Используется встроенная инструкция на английском"
        value={value}
        onChange={onChange}
      />
      <Accordion variant="contained">
        <Accordion.Item value="preview">
          <Accordion.Control>Инструкция без закреплений</Accordion.Control>
          <Accordion.Panel>
            <Text size="sm" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
              {(value.trim() || DEFAULT_MEMORY_PROMPT).replaceAll("{{memoryBudget}}", String(MEMORY_LIMIT))}
            </Text>
          </Accordion.Panel>
        </Accordion.Item>
      </Accordion>
      <Button variant="subtle" disabled={value === DEFAULT_MEMORY_PROMPT} onClick={() => onChange(DEFAULT_MEMORY_PROMPT)}>
        Вернуть исходный промпт
      </Button>
    </>
  );
}
