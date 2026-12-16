import { Button, Group, Modal, Stack, Text, Textarea } from "@mantine/core";
import { useState } from "react";
import { COAUTHOR_MESSAGE_MAX_LENGTH } from "../../types/coauthor";

interface EditMessageModalProps {
  initialText: string;
  opened: boolean;
  disabled: boolean;
  onCancel: () => void;
  onSubmit: (text: string) => Promise<void>;
}

export function EditMessageModal({ initialText, opened, disabled, onCancel, onSubmit }: EditMessageModalProps) {
  const [draft, setDraft] = useState(initialText);
  const text = draft.trim();
  return (
    <Modal opened={opened} title="Редактировать сообщение" onClose={onCancel} centered size="md">
      <Stack gap="sm">
        <Textarea
          aria-label="Текст сообщения"
          data-autofocus
          autosize
          minRows={3}
          maxRows={10}
          maxLength={COAUTHOR_MESSAGE_MAX_LENGTH}
          value={draft}
          onChange={(event) => setDraft(event.currentTarget.value)}
        />
        <Text size="sm" c="dimmed">
          {text === initialText && "Отправьте тот же текст, чтобы получить новый ответ. "}
          Последующие сообщения и непринятые предложения будут заменены. Изменения в карточках сохранятся.
        </Text>
        <Group grow>
          <Button variant="default" onClick={onCancel}>Отмена</Button>
          <Button disabled={disabled || !text} onClick={() => void onSubmit(text)}>Отправить</Button>
        </Group>
      </Stack>
    </Modal>
  );
}
