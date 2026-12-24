import { Text } from "@mantine/core";
import { InfoRow } from "../../../../shared/components/InfoRow";
import { SettingsCard } from "../../../../shared/components/SettingsCard";
import { TokenBudgetBar } from "../../../../shared/components/TokenBudgetBar";
import type { StoryStats } from "../../types/story";

// Токены — оценка (~), с разделителями разрядов.
const fmtTokens = (n: number) => `~${n.toLocaleString("ru-RU")}`;

/** Статистика истории: токены всех веток и текущей, заполнение контекста запроса. */
export function StoryStatsCard({ stats }: { stats: StoryStats }) {
  return (
    <SettingsCard title="Статистика">
      <InfoRow label="Вся история" value={fmtTokens(stats.tokensTotal)} hint="Токенов в сообщениях всех веток" />
      <InfoRow label="Текущая ветка" value={fmtTokens(stats.tokensActiveBranch)} hint="Токенов в сообщениях ветки" />
      <InfoRow label="Живая история" value={fmtTokens(stats.tokensLive)} />
      <InfoRow label="Память и закрепления" value={fmtTokens(stats.tokensMemory)} />
      <InfoRow
        label="Остальные части запроса"
        value={fmtTokens(Math.max(0, stats.tokensPrompt - stats.tokensMemory - stats.tokensLive))}
      />
      <InfoRow label="Резерв ответа" value={fmtTokens(stats.responseReserve)} />
      <div>
        <Text size="sm" fw={500}>
          Запрос с промптами
        </Text>
        <Text size="xs" c="dimmed" mb={6}>
          До обрезки, с учётом книги знаний. Из окна вычтен резерв ответа.
        </Text>
        <TokenBudgetBar
          used={stats.tokensPrompt}
          limit={stats.contextLimit == null ? null : Math.max(0, stats.contextLimit - stats.responseReserve)}
        />
      </div>
    </SettingsCard>
  );
}
