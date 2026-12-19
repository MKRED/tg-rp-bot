import { Loader, Text, UnstyledButton } from "@mantine/core";
import { BookOpen, ChevronRight, FileText, List, PenLine, Search } from "lucide-react";
import { stepLabel } from "../../lib/steps";
import type { CoauthorChat, CoauthorStep } from "../../types/coauthor";
import styles from "./CoauthorFeed.module.css";

const ICONS = { cards: List, card: BookOpen, search: Search, edit_block: FileText, apply_patch: PenLine } as const;

interface StepsListProps {
  steps: CoauthorStep[];
  chat: CoauthorChat;
  onOpen: (cardId: number, blockId: string) => void;
}

/** Заменённая версия остаётся в ленте обычным серым шагом без перехода в карточку. */
export function StepsList({ steps, chat, onOpen }: StepsListProps) {
  return (
    <ul className={styles.steps}>
      {steps.map((step, index) => {
        const Icon = ICONS[step.kind === "edit" ? step.tool : step.kind] ?? PenLine;
        const proposal = step.kind === "edit" ? chat.proposals.find((p) => p.id === step.proposalId) : undefined;
        const label = stepLabel(step, chat.cards, proposal);
        const running = step.status === "running";
        const canOpen = step.kind === "edit" && step.status === "done" && proposal?.status !== "superseded" &&
          chat.cards.some((card) => card.id === step.cardId && card.blocks.some((block) => block.id === step.blockId));
        const content = (
          <>
            <span className={styles.stepIcon} aria-hidden>
              {running && step.kind !== "edit" ? <Loader size={14} /> : <Icon size={14} />}
            </span>
            <Text component="span" size="sm" className={styles.stepLabel}>{label}</Text>
            {running && step.kind === "edit" && <Loader className={styles.stepEnd} size={14} aria-hidden />}
          </>
        );
        return (
          <li key={`${index}-${step.id}`} data-edit={step.kind === "edit" || undefined} aria-busy={running || undefined}>
            {canOpen ? (
              <UnstyledButton className={styles.step} onClick={() => onOpen(step.cardId, step.blockId)}>
                {content}
                <ChevronRight className={styles.stepEnd} size={14} aria-hidden />
              </UnstyledButton>
            ) : (
              <div className={styles.step}>{content}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
