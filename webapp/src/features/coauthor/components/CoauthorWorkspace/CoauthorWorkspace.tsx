import { useEffect, useRef, useState } from "react";
import { ApiError } from "../../../../shared/api/client";
import { PromptEditorOverlay } from "../../../../shared/components/PromptEditorOverlay";
import { editCoauthorBlock } from "../../api/coauthor-api";
import { useToast } from "../../../../shared/toast";
import { useCoauthorActions } from "../../hooks/useCoauthorActions";
import { coauthorErrorCodeMessage } from "../../lib/errors";
import { pendingProposals } from "../../lib/proposals";
import type { CoauthorBlock, CoauthorChat, CoauthorProposal } from "../../types/coauthor";
import { CardsPanel } from "../CardsPanel";
import { CoauthorFeed } from "../CoauthorFeed";
import { CoauthorHeader, type CoauthorTab } from "../CoauthorHeader";
import { CoauthorInput, type CoauthorInputHandle } from "../CoauthorInput";
import styles from "./CoauthorWorkspace.module.css";

interface CoauthorWorkspaceProps {
  chat: CoauthorChat;
  setChat: React.Dispatch<React.SetStateAction<CoauthorChat | undefined>>;
  onSettings: () => void;
}

/**
 * Экран чата соавтора. На телефоне — вкладки «Чат / Карточки» (видна одна панель), на ПК — чат слева,
 * карточки справа. Поле ввода живёт в панели чата: «Переделать» в карточках переключает на чат и
 * подставляет черновик просьбы.
 */
export function CoauthorWorkspace({ chat, setChat, onSettings }: CoauthorWorkspaceProps) {
  const { showToast } = useToast();
  const inputRef = useRef<CoauthorInputHandle>(null);
  const cardsRef = useRef<HTMLElement>(null);
  const [tab, setTab] = useState<CoauthorTab>("chat");
  const [selectedCardId, setSelectedCardId] = useState(chat.cards[0]?.id ?? 0);
  const { send, rewrite, sendingText, live, liveProposals, answer, answering, review, reviewing } = useCoauthorActions(chat.id, setChat);
  const visibleChat = liveProposals ? { ...chat, proposals: liveProposals } : chat;

  // Ход, который мы застали идущим (страницу обновили посреди него), упал — узнаём из lastError после
  // опроса. Только на переходе running → нет: ошибку своей отправки уже показал тост, а старая ошибка
  // при обычном открытии чата не к месту.
  const wasRunning = useRef(chat.running);
  useEffect(() => {
    if (wasRunning.current && !chat.running && chat.lastError) {
      showToast({ type: "error", message: coauthorErrorCodeMessage(chat.lastError) });
    }
    wasRunning.current = chat.running;
  }, [chat.running, chat.lastError, showToast]);

  const thinking = sendingText !== null || answering || chat.running;
  const busy = thinking || reviewing;
  // Обычное сообщение пропустило бы весь блок, включая уже заполненные ответы.
  const questionsPending = !answering && chat.feed.some((item) => item.kind === "questions" && item.answers === null);

  // Снимок при открытии остаётся привязан к исходной карточке даже при обновлении чата.
  const [editor, setEditor] = useState<{ cardId: number; block: CoauthorBlock }>();
  const [saving, setSaving] = useState(false);
  const saveBlock = async (content: string) => {
    if (!editor || saving) return;
    const { cardId, block } = editor;
    setSaving(true);
    try {
      const result = await editCoauthorBlock(chat.id, { cardId, blockId: block.id, baseContent: block.content, content });
      setChat(result.chat);
      setEditor(undefined);
    } catch (err) {
      let message = "Не удалось сохранить блок. Попробуйте ещё раз.";
      if (err instanceof ApiError && err.status === 409) {
        message = err.message === "stale"
          ? "Блок изменился. Скопируйте свой текст и обновите страницу."
          : "Карточка или чат заняты. Повторите сохранение чуть позже.";
      }
      showToast({ type: "error", message });
    } finally {
      setSaving(false);
    }
  };

  const openCard = (cardId: number, blockId: string) => {
    setSelectedCardId(cardId);
    setTab("cards");
    // Дожидаемся переключения карточки и появления панели на телефоне.
    requestAnimationFrame(() => {
      const block = cardsRef.current?.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(blockId)}"]`);
      block?.focus({ preventScroll: true });
      block?.scrollIntoView({ block: "start", behavior: "smooth" });
    });
  };

  const redo = (proposal: CoauthorProposal) => {
    const card = chat.cards.find((c) => c.id === proposal.cardId);
    const block = card?.blocks.find((b) => b.id === proposal.blockId);
    setTab("chat");
    inputRef.current?.setDraft(`Переделай «${block?.title ?? proposal.blockId}» у ${card?.name ?? "карточки"}: `);
  };

  return (
    <>
      <CoauthorHeader
        name={chat.name}
        cardCount={chat.cards.length}
        historyUsage={chat.historyUsage}
        hasPreset={chat.presetId != null}
        pendingCount={pendingProposals(visibleChat).length}
        tab={tab}
        onTab={setTab}
        onSettings={onSettings}
      />
      <div className={styles.body} data-tab={tab}>
        <section className={styles.chatPane} aria-label="Чат">
          <CoauthorFeed
            chat={visibleChat}
            sendingText={sendingText}
            live={live}
            thinking={thinking}
            onRewrite={rewrite}
            editingDisabled={busy || saving}
            onAnswer={answer}
            onOpenCard={openCard}
            onSuggest={(text) => inputRef.current?.setDraft(`${text}. `)}
          />
          <CoauthorInput ref={inputRef} onSend={send} busy={thinking} questionsPending={questionsPending} />
        </section>
        <section ref={cardsRef} className={styles.cardsPane} aria-label="Карточки">
          <CardsPanel
            chat={visibleChat}
            live={live}
            selectedCardId={selectedCardId}
            onSelect={setSelectedCardId}
            busy={busy}
            onReview={(ids, accept) => void review(ids, accept)}
            onOpenBlock={(cardId, block) => setEditor({ cardId, block })}
            onRedo={questionsPending ? undefined : redo}
          />
        </section>
      </div>
      {editor && (
        <PromptEditorOverlay
          opened
          title={editor.block.title}
          value={editor.block.content}
          placeholder="Текст блока…"
          saving={saving}
          onClose={() => setEditor(undefined)}
          onSave={saveBlock}
        />
      )}
    </>
  );
}
