import type { CoauthorCard, CoauthorFeedItem, CoauthorProposal, CoauthorStep } from "../types/coauthor";

const EDIT_LABELS = {
  edit_block: "Запись блока",
  apply_patch: "Редактирование блока",
};

/** Один блок может меняться несколько раз. Метку в карточке берём из шага именно этой версии. */
export function proposalToolLabels(feed: CoauthorFeedItem[]): Map<string, string> {
  const labels = new Map<string, string>();
  for (const item of feed) {
    if (item.kind !== "steps") continue;
    for (const step of item.steps) {
      if (step.kind === "edit" && step.proposalId) labels.set(step.proposalId, EDIT_LABELS[step.tool]);
    }
  }
  return labels;
}

/** Подпись шага хода: пока идёт — что ИИ делает, потом — что сделано. */
export function stepLabel(step: CoauthorStep, cards: CoauthorCard[], proposal?: CoauthorProposal): string {
  const running = step.status === "running";
  switch (step.kind) {
    case "cards":
      return running ? "Смотрит список карточек" : "Получен список карточек";
    case "card": {
      const name = cards.find((c) => c.id === step.cardId)?.name ?? "карточка убрана из чата";
      return `${running ? "Читает карточку" : "Прочитана карточка"}: ${name}`;
    }
    case "search":
      return `${running ? "Ищет в интернете" : "Поиск"}: «${step.query}»`;
    case "edit": {
      const card = cards.find((c) => c.id === step.cardId);
      const block = card?.blocks.find((b) => b.id === step.blockId);
      // Карточку могли убрать из чата после этого хода — старый шаг остаётся без названий.
      const target = card && block ? `${card.name} · ${block.title}` : (card?.name ?? "блок удалён");
      const action = EDIT_LABELS[step.tool] ?? "Правка";
      const decision = proposal && {
        pending: "",
        accepted: " · принято",
        rejected: " · отклонено",
        superseded: " · заменено",
      }[proposal.status];
      return `${action}: ${target}${decision ?? ""}`;
    }
  }
}
