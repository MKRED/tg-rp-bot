import { useState } from "react";
import type { AskUserQuestion } from "@tg-rp-bot/shared";
import { AskUserQuestionsCarousel } from "../../../../shared/components/AskUserQuestionsCarousel";
import type { CoauthorAnswerInput } from "../../types/coauthor";
import { AnsweredQuestions } from "./AnsweredQuestions";

interface PendingQuestionsProps {
  questionSetId: string;
  questions: AskUserQuestion[];
  onAnswer: (input: CoauthorAnswerInput) => Promise<void>;
}

export function PendingQuestions({ questionSetId, questions, onAnswer }: PendingQuestionsProps) {
  // После ошибки сервер может вернуть те же вопросы новым массивом. Пока ключ блока
  // прежний, сохраняем ссылку, чтобы карусель не сбросила ответы, дополнение и шаг.
  const [draftQuestions] = useState(questions);
  const [submitted, setSubmitted] = useState<CoauthorAnswerInput | null>(null);

  async function submit(input: CoauthorAnswerInput) {
    setSubmitted(input);
    try {
      await onAnswer(input);
    } finally {
      // При успехе лента уже заменила этот блок сохранённым ответом.
      setSubmitted(null);
    }
  }

  return (
    <>
      <div hidden={submitted !== null}>
        <AskUserQuestionsCarousel
          title={draftQuestions.length > 1 ? "Вопросы ИИ" : "Вопрос ИИ"}
          questions={draftQuestions}
          submitting={submitted !== null}
          onSubmit={(answers, note) => void submit({ questionSetId, skipped: false, answers, note })}
          onSkipAll={(note) => void submit({ questionSetId, skipped: true, note })}
        />
      </div>
      {submitted && (
        <AnsweredQuestions
          questions={draftQuestions}
          answers={submitted.skipped ? [] : submitted.answers.map((answer) => answer.trim())}
          skipped={submitted.skipped}
        />
      )}
    </>
  );
}
