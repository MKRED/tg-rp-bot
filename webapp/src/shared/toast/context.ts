import { createContext } from "react";

/** Тип уведомления — задаёт иконку и цвет акцента. */
/** info — нейтральное «процесс идёт», не успех и не ошибка. */
export type ToastType = "success" | "error" | "info";

export interface ToastOptions {
  /** Группа сменяющих друг друга уведомлений одной операции. */
  id?: string;
  /** Текст уведомления. */
  message: string;
  /** Тип (по умолчанию success). */
  type?: ToastType;
  /** Время до автозакрытия, мс (по умолчанию задаёт провайдер). */
  duration?: number;
}

export interface ToastContextValue {
  /** Показать уведомление. Новое вытесняет предыдущее. */
  showToast: (opts: ToastOptions) => void;
  hideToast: (id: string) => void;
}

/** Контекст тостов. null вне ToastProvider — useToast тогда бросает понятную ошибку. */
export const ToastContext = createContext<ToastContextValue | null>(null);
