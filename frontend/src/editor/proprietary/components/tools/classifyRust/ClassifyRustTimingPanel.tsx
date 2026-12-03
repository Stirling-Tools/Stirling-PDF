import { Stack, Text } from "@mantine/core";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import type { ClassifierTimings } from "@editor/services/classifyComparison";

interface Props {
  timings: ClassifierTimings;
  files: number;
}

export default function ClassifyRustTimingPanel({ timings, files }: Props) {
  const { t } = useTranslation();
  return (
    <Stack gap="xs" data-testid="classify-timing">
      <Text size="sm" fw={600}>
        {t("classifyRust.timing.files", "Totals for {{files}} file(s)", {
          files,
        })}
      </Text>
      <Text size="sm">{typescriptLine(timings.typescript, t)}</Text>
      <Text size="sm">{rustBrowserLine(timings.rustBrowser, t)}</Text>
      <Text size="sm">{rustServerLine(timings.rustServer, t)}</Text>
      <Text size="xs" c="dimmed">
        {t(
          "toolTiming.firstRun",
          "The first run includes one-off setup, so run it again for a steady-state time.",
        )}
      </Text>
    </Stack>
  );
}

const ms = (value: number) => Math.round(value);

function typescriptLine(
  timing: ClassifierTimings["typescript"],
  t: TFunction,
): string {
  if (timing === null) {
    return t(
      "classifyRust.timing.typescriptUnavailable",
      "TypeScript in your browser: no verdicts",
    );
  }
  return t(
    "classifyRust.timing.typescript",
    "TypeScript in your browser: {{ms}} ms",
    { ms: ms(timing) },
  );
}

function rustBrowserLine(
  timing: ClassifierTimings["rustBrowser"],
  t: TFunction,
): string {
  if (timing === null) {
    return t(
      "classifyRust.timing.rustBrowserUnavailable",
      "Rust in your browser: no verdicts",
    );
  }
  return t(
    "classifyRust.timing.rustBrowser",
    "Rust in your browser: {{classify}} ms, {{withSaving}} ms with saving",
    { classify: ms(timing.classify), withSaving: ms(timing.withSaving) },
  );
}

function rustServerLine(
  timing: ClassifierTimings["rustServer"],
  t: TFunction,
): string {
  if (timing === null) {
    return t(
      "classifyRust.timing.rustServerUnavailable",
      "Rust on the server: no verdicts",
    );
  }
  if (timing.classify === null || timing.withSaving === null) {
    return t(
      "classifyRust.timing.rustServerRoundTrip",
      "Rust on the server: {{roundTrip}} ms round trip",
      { roundTrip: ms(timing.roundTrip) },
    );
  }
  return t(
    "classifyRust.timing.rustServer",
    "Rust on the server: {{classify}} ms, {{withSaving}} ms with saving, {{roundTrip}} ms round trip",
    {
      classify: ms(timing.classify),
      withSaving: ms(timing.withSaving),
      roundTrip: ms(timing.roundTrip),
    },
  );
}
