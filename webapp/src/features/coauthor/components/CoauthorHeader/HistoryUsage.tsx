import { ActionIcon, Group, Popover, Progress, RingProgress, Text } from "@mantine/core";
import { tokenBudget } from "../../../../shared/text/token-budget";
import type { CoauthorChat } from "../../types/coauthor";
import styles from "./CoauthorHeader.module.css";

const tokens = (value: number) => value.toLocaleString("ru-RU");

export function HistoryUsage({ usage, hasPreset }: { usage: CoauthorChat["historyUsage"]; hasPreset: boolean }) {
  const { total, used, limit, omittedTurns } = usage;
  const { pct, level } = tokenBudget(used, limit);
  const color = level === "over" ? "red" : level === "warn" ? "yellow" : "accent";
  let label = hasPreset ? "∞" : "—";
  if (limit !== null) {
    // Не округляем неполное окно до 100% и не скрываем превышение лимита последним ходом.
    label = `${Math.min(pct, 99)}%`;
    if (used > limit) label = ">100%";
    else if (used === limit) label = "100%";
    else if (used > 0 && used < limit / 100) label = "<1%";
  }

  return (
    <Popover position="bottom-end" width="min(300px, 90vw)" withArrow shadow="md">
      <Popover.Target>
        <ActionIcon
          variant="subtle"
          color="gray"
          size="xl"
          classNames={{ root: styles.usage, icon: styles.usageContent }}
          aria-label={`Контекст истории: ${label}`}
        >
          {limit !== null && <RingProgress size={22} thickness={3} sections={[{ value: pct, color }]} aria-hidden />}
          {label}
        </ActionIcon>
      </Popover.Target>
      <Popover.Dropdown>
        <Text size="sm" fw={600} mb="xs">Контекст истории · токены</Text>
        <Group justify="space-between" gap={4}>
          <Text size="sm" c="dimmed">Вся история</Text>
          <Text size="sm">~{tokens(total)}</Text>
        </Group>
        <Group justify="space-between" gap={4} mt={4}>
          <Text size="sm">В контексте</Text>
          <Text size="sm" fw={600}>
            {hasPreset ? `~${tokens(used)} / ${limit === null ? "∞" : tokens(limit)}` : "—"}
          </Text>
        </Group>
        {limit !== null && <Progress mt={8} value={pct} color={color} size="sm" aria-label="Заполнение контекста" />}
        <Text size="xs" mt="xs">
          {!hasPreset ? "Выберите пресет ИИ в настройках чата."
            : limit === null ? "В пресете нет лимита истории."
            : omittedTurns > 0 ? `Старых ходов вне контекста: ${omittedTurns}. Они остались в чате.`
            : "Вся история в контексте."}
          {limit !== null && used > limit && " Последний ход сохранён целиком сверх лимита."}
        </Text>
        <Text size="xs" c="dimmed" mt={6}>
          Лимит задаёт пресет ИИ. В оценку входят переписка, вызовы инструментов и их результаты. Системный промпт и изображения не учитываются.
        </Text>
      </Popover.Dropdown>
    </Popover>
  );
}
