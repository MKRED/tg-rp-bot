import { Text, UnstyledButton } from "@mantine/core";
import { ChevronRight } from "lucide-react";
import { estimateTokens } from "../../../../shared/text/tokens";
import type { CoauthorBlock } from "../../types/coauthor";
import styles from "./CardsPanel.module.css";

export function PlainBlock({ block, onOpen }: { block: CoauthorBlock; onOpen: () => void }) {
  const empty = !block.content.trim();
  return (
    <UnstyledButton
      data-block-id={block.id}
      className={`${styles.block} ${styles.editable}`}
      onClick={onOpen}
      aria-haspopup="dialog"
      aria-label={`${block.title}: ${empty ? "заполнить блок" : "открыть в редакторе"}`}
    >
      <span className={styles.blockRow}>
        <span className={styles.blockTitle}>{block.title}</span>
        {!empty && (
          <Text component="span" size="xs" c="dimmed">
            ~{estimateTokens(block.content)} ток.
          </Text>
        )}
      </span>
      <span className={styles.blockRow}>
        <Text component="span" size="sm" lineClamp={5} c={empty ? "dimmed" : undefined} className={styles.text}>
          {empty ? "Заполнить блок" : block.content}
        </Text>
        <ChevronRight size={18} className={styles.chevron} aria-hidden />
      </span>
    </UnstyledButton>
  );
}
