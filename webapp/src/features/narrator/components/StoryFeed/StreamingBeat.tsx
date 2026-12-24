import { Loader } from "@mantine/core";
import { BeatText } from "../StoryMessageItem/BeatText";
import styles from "./StoryFeed.module.css";

interface StreamingBeatProps {
  /** Накопленный текст бита; пустой — первые токены ещё не пришли. */
  text: string;
}

export function StreamingBeat({ text }: StreamingBeatProps) {
  if (!text) {
    return (
      <div className={styles.status} aria-live="polite">
        <Loader type="dots" size="sm" aria-label="Рассказчик пишет" />
      </div>
    );
  }
  return <BeatText text={text} streaming />;
}
