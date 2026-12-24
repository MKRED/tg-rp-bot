import { startTransition, useActionState, useCallback, useOptimistic } from "react";

/**
 * Одна очередь на группу настроек. Правки видны сразу, а save получает их по порядку.
 * Владелец saved обновляет его при успехе и сообщает об ошибках. Когда очередь пуста,
 * интерфейс показывает актуальный saved, поэтому отдельная копия для отката не нужна.
 */
export function useQueuedSettings<T extends object>(
  saved: T,
  save: (patch: Partial<T>) => void | Promise<unknown>,
) {
  const [settings, apply] = useOptimistic(saved, (prev, patch: Partial<T>) => ({ ...prev, ...patch }));
  const [, enqueue, saving] = useActionState(async (_: void, patch: Partial<T>) => {
    try {
      await save(patch);
    } catch (error) {
      // Отклонённый Promise прервал бы всю очередь useActionState, включая более свежие правки.
      console.error("Failed to save settings", error);
    }
  }, undefined);

  const update = useCallback((patch: Partial<T>) => {
    startTransition(() => {
      apply(patch);
      enqueue(patch);
    });
  }, [apply, enqueue]);

  return { settings, update, saving };
}
