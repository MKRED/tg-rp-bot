import { Group, SegmentedControl, Text } from "@mantine/core";
import { CANVAS_RESOLUTIONS, type CanvasResolution } from "@tg-rp-bot/shared";

interface ResolutionControlProps {
  value: CanvasResolution;
  onChange: (resolution: CanvasResolution) => void;
}

export function ResolutionControl({ value, onChange }: ResolutionControlProps) {
  return (
    <Group justify="space-between" gap="xs">
      <Text size="sm" c="dimmed">Разрешение</Text>
      <SegmentedControl
        size="xs"
        aria-label="Разрешение"
        data={CANVAS_RESOLUTIONS.map(String)}
        value={String(value)}
        onChange={(next) => onChange(Number(next) as CanvasResolution)}
      />
    </Group>
  );
}
