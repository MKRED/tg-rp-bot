import { Clapperboard } from "lucide-react";
import { useState } from "react";
import { useParams } from "react-router-dom";
import { ROUTES, bookEditPath, narratorTemplateEditPath, presetEditPath, storySettingsPath } from "../../app/routes";
import { useTransitionNavigate } from "../../app/useTransitionNavigate";
import { AppPage } from "../../shared/components/AppPage";
import { DeleteButton } from "../../shared/components/DeleteButton";
import { EmptyState } from "../../shared/components/EmptyState";
import { PromptEditorField } from "../../shared/components/PromptEditorField";
import { SettingsCard } from "../../shared/components/SettingsCard";
import { TitleCard } from "../../shared/components/TitleCard";
import { TranslateSettingsCard } from "../../shared/components/TranslateSettingsCard";
import { useQueuedSettings } from "../../shared/hooks/useQueuedSettings";
import { confirmAction } from "../../shared/telegram/confirm";
import { useToast } from "../../shared/toast";
import {
  AUTO_SCOPE_OPTIONS,
  SCOPE_OPTIONS,
  StoryCompactCard,
  StoryFeedCard,
  StoryLinksCard,
  StoryStatsCard,
  removeStory,
  renameStory,
  updateStoryPremise,
  useStory,
  useStorySettings,
  useStoryStats,
  type StoryLinkTarget,
  type StoryDetail,
} from "../../features/narrator";

/** Куда ведёт строка «Состава истории»: редактирование записи, а если её удалили — список. */
function linkPath(target: StoryLinkTarget): string {
  switch (target.kind) {
    case "book":
      return bookEditPath(target.id);
    case "template":
      return target.id !== null ? narratorTemplateEditPath(target.id) : ROUTES.narratorTemplates;
    case "preset":
      return target.id !== null ? presetEditPath(target.id) : ROUTES.presets;
  }
}

/** Настройки истории: название, из чего собрана, премиза, лента, перевод, сжатие, статистика, удаление. */
export function StorySettingsPage() {
  const { id } = useParams<{ id: string }>();
  const storyId = Number(id);
  const navigate = useTransitionNavigate();
  const { showToast } = useToast();
  const { story, loading: storyLoading } = useStory(storyId);
  const { settings: savedSettings, loading: settingsLoading, save } = useStorySettings(storyId);
  const { stats, loading: statsLoading, reload: reloadStats } = useStoryStats(storyId);
  const [deleting, setDeleting] = useState(false);
  const [savedText, setSavedText] = useState<Partial<Pick<StoryDetail, "title" | "premise">>>({});

  // Все поля экрана меняются сразу. Название и премизу API принимает отдельными PATCH.
  const { settings, update, saving } = useQueuedSettings(
    { ...savedSettings, title: story?.title ?? null, premise: story?.premise ?? "", ...savedText },
    async ({ title, premise, ...patch }) => {
      try {
        if (title !== undefined) {
          const result = await renameStory(storyId, title ?? "");
          setSavedText((prev) => ({ ...prev, ...result }));
        }
        if (premise !== undefined) {
          const result = await updateStoryPremise(storyId, premise);
          setSavedText((prev) => ({ ...prev, ...result }));
        }
        if (Object.keys(patch).length) await save(patch);
        if (premise !== undefined || patch.compactEnabled !== undefined || patch.compactPortion !== undefined) {
          await reloadStats();
        }
      } catch (err) {
        console.error("Failed to update story settings", err);
        const field = title !== undefined ? "название" : premise !== undefined ? "премизу" : "настройку";
        showToast({ type: "error", message: `Не удалось сохранить ${field}` });
      }
    },
  );

  // returnTo — чтобы «Назад» Telegram с экрана книги/шаблона/пресета вернула сюда (BackButtonBridge).
  const openLink = (target: StoryLinkTarget) => navigate(linkPath(target), { state: { returnTo: storySettingsPath(storyId) } });

  const handleDelete = async () => {
    const ok = await confirmAction("Удалить историю? Все биты будут потеряны.", {
      title: "Удаление истории",
      confirmText: "Удалить",
    });
    if (!ok) return;
    setDeleting(true);
    try {
      await removeStory(storyId);
      navigate(ROUTES.stories);
    } catch (err) {
      console.error("Failed to delete story", err);
      showToast({ type: "error", message: "Не удалось удалить историю" });
      setDeleting(false);
    }
  };

  // Один лоадер на весь экран: три запроса идут параллельно и приходят почти вместе.
  const loading = storyLoading || settingsLoading || statsLoading;

  return (
    <AppPage
      title="Настройки истории"
      tabTitle={story && `${settings.title ?? story.book.name} — настройки истории`}
      loading={loading}
    >
      {!story ? (
        <EmptyState icon={Clapperboard} title="История не найдена" description="Возможно, она была удалена." />
      ) : (
        <>
          <TitleCard
            title={settings.title}
            placeholder={story.book.name}
            description="Оставьте пустым, чтобы показывать имя книги знаний"
            ariaLabel="Название истории"
            onCommit={(title) => update({ title: title || null })}
          />
          <StoryLinksCard story={story} onOpen={openLink} />
          <SettingsCard title="Премиза">
            <PromptEditorField
              header="Сценарий / премиза"
              hint="Куда вести сцену, тон, завязка. В текст истории не попадает, но влияет на следующие биты."
              placeholder="Куда ведём историю, тон, завязка…"
              value={settings.premise}
              onChange={(value) => {
                const premise = value.trim();
                if (premise !== settings.premise.trim()) update({ premise });
              }}
            />
          </SettingsCard>
          <StoryFeedCard settings={settings} onUpdate={update} />
          <TranslateSettingsCard
            settings={settings}
            onUpdate={update}
            scopeOptions={SCOPE_OPTIONS}
            autoScopeOptions={AUTO_SCOPE_OPTIONS}
            description="Кнопка перевода под битами и директивами"
          />
          <StoryCompactCard
            messages={story.messages}
            storyId={storyId}
            settings={settings}
            onUpdate={update}
            saving={saving}
            stats={stats}
            onChanged={reloadStats}
          />
          <StoryStatsCard stats={stats} />
          <DeleteButton onClick={handleDelete} disabled={deleting}>
            Удалить историю
          </DeleteButton>
        </>
      )}
    </AppPage>
  );
}
