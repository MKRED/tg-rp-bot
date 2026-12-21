import { ActionIcon, Loader, Text } from "@mantine/core";
import { motion } from "framer-motion";
import { Pencil } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { EditMessageModal } from "./EditMessageModal";
import { PendingQuestions } from "./PendingQuestions";
import { MOTION_TRANSITION } from "../../../../shared/theme/motion";
import type { CoauthorLiveItem } from "@tg-rp-bot/shared";
import { liveShowsActivity } from "../../lib/liveTurn";
import type { CoauthorAnswerInput, CoauthorChat, CoauthorFeedItem, CoauthorRewriteInput } from "../../types/coauthor";
import { AnsweredQuestions } from "./AnsweredQuestions";
import { EmptyChat } from "./EmptyChat";
import { FeedText } from "./FeedText";
import { StepsList } from "./StepsList";
import styles from "./CoauthorFeed.module.css";

interface CoauthorFeedProps {
  chat: CoauthorChat;
  /** Отправленное сообщение, на которое ещё нет ответа. */
  sendingText: string | null;
  /** Шаги и текст своего идущего хода, по мере прихода из потока. */
  live: CoauthorLiveItem[];
  /** ИИ сейчас работает (своя отправка, ответ на вопросы или ход, начатый до обновления страницы). */
  thinking: boolean;
  editingDisabled: boolean;
  onRewrite: (input: CoauthorRewriteInput) => Promise<boolean>;
  onAnswer: (input: CoauthorAnswerInput) => Promise<void>;
  onOpenCard: (cardId: number, blockId: string) => void;
  onSuggest: (text: string) => void;
}

/** Лента чата соавтора — единственное, что здесь прокручивается. Держится у низа при новых сообщениях. */
export function CoauthorFeed({
  chat, sendingText, live, thinking, editingDisabled, onRewrite, onAnswer, onOpenCard, onSuggest,
}: CoauthorFeedProps) {
  const [edit, setEdit] = useState<{ index: number; text: string; historyRevision: string }>();
  const rewriting = edit && sendingText !== null && edit.historyRevision === chat.historyRevision;
  const submitEdit = async (text: string) => {
    if (!edit || editingDisabled) return;
    const turnIndex = chat.feed.slice(0, edit.index).filter((item) => item.kind === "user").length;
    if (await onRewrite({ text, turnIndex, historyRevision: edit.historyRevision })) setEdit(undefined);
  };
  // Одинаковое дерево во время стрима и после done. Уже показанные строки сохраняют свои узлы и высоту.
  const feed: CoauthorFeedItem[] = rewriting ? chat.feed.slice(0, edit.index) : [...chat.feed];
  if (sendingText !== null) feed.push({ kind: "user", text: sendingText });
  feed.push(...live);
  const last = feed.at(-1);
  const activity = chat.running && (last?.kind === "assistant" || last?.kind === "steps") ? last : live.at(-1);
  const showThinking = thinking && !liveShowsActivity(activity);

  const feedRef = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const tailSize = last?.kind === "assistant" ? last.text.length : last?.kind === "steps" ? last.steps.length : 0;
  useLayoutEffect(() => {
    const el = feedRef.current;
    if (el && (follow.current || (sendingText !== null && live.length === 0))) el.scrollTop = el.scrollHeight;
  }, [feed.length, tailSize, showThinking]);

  if (feed.length === 0 && !thinking) {
    return (
      <div className={styles.feed}>
        <EmptyChat chat={chat} onSuggest={onSuggest} />
      </div>
    );
  }

  return (
    <div
      className={styles.feed}
      ref={feedRef}
      onScroll={(e) => {
        const el = e.currentTarget;
        follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
      }}
    >
      {edit && (
        <EditMessageModal
          initialText={edit.text}
          opened={!rewriting}
          disabled={editingDisabled}
          onCancel={() => setEdit(undefined)}
          onSubmit={submitEdit}
        />
      )}
      <div className={styles.inner}>
        {feed.map((item, i) => {
          let node;
          switch (item.kind) {
            case "user":
              node = (
                <div className={`${styles.user} ${styles.editable}`}>
                  {item.text}
                  <ActionIcon
                    variant="subtle"
                    color="var(--mantine-primary-color-contrast)"
                    className={styles.editButton}
                    size="xl"
                    aria-label="Редактировать сообщение"
                    disabled={editingDisabled}
                    onClick={() => setEdit({ index: i, text: item.text, historyRevision: chat.historyRevision })}
                  >
                    <Pencil size={16} />
                  </ActionIcon>
                </div>
              );
              break;
            case "assistant":
              node = (
                <div className={styles.assistant}>
                  <FeedText text={item.text.trim()} />
                </div>
              );
              break;
            case "steps":
              node = <StepsList steps={item.steps} chat={chat} onOpen={onOpenCard} />;
              break;
            case "questions":
              node =
                item.answers === null ? (
                  <PendingQuestions
                    key={item.questionSetId}
                    questionSetId={item.questionSetId}
                    questions={item.questions}
                    onAnswer={onAnswer}
                  />
                ) : (
                  <AnsweredQuestions questions={item.questions} answers={item.answers} skipped={item.skipped} />
                );
              break;
          }
          return (
            <motion.div
              key={i}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={MOTION_TRANSITION}
            >
              {node}
            </motion.div>
          );
        })}
        {showThinking && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={MOTION_TRANSITION}>
            <div className={styles.thinking} role="status">
              <Loader type="dots" size="sm" />
              <Text size="sm" c="dimmed">
                Думает…
              </Text>
            </div>
          </motion.div>
        )}
      </div>
    </div>
  );
}
