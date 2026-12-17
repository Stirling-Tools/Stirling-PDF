import { Stack, Text } from "@mantine/core";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import type {
  ClassifierTimings,
  ServerTiming,
} from "@editor/services/classifyComparison";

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
      <Text size="sm">
        {serverLine(
          t("classifyRust.timing.rustServer", "Rust natively on the server"),
          timings.rustServer,
          t,
        )}
      </Text>
      <Text size="sm">
        {serverLine(
          t("classifyRust.timing.rustServerWasm", "Rust as wasm on the server"),
          timings.rustServerWasm,
          t,
        )}
      </Text>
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

function unavailable(classifier: string, t: TFunction): string {
  return t("classifyRust.timing.unavailable", "{{classifier}}: no verdicts", {
    classifier,
  });
}

function typescriptLine(
  timing: ClassifierTimings["typescript"],
  t: TFunction,
): string {
  const classifier = t(
    "classifyRust.timing.typescript",
    "TypeScript in your browser",
  );
  if (timing === null) return unavailable(classifier, t);
  return t("classifyRust.timing.total", "{{classifier}}: {{ms}} ms", {
    classifier,
    ms: ms(timing),
  });
}

function rustBrowserLine(
  timing: ClassifierTimings["rustBrowser"],
  t: TFunction,
): string {
  const classifier = t(
    "classifyRust.timing.rustBrowser",
    "Rust in your browser",
  );
  if (timing === null) return unavailable(classifier, t);
  return t(
    "classifyRust.timing.withSaving",
    "{{classifier}}: {{classify}} ms, {{withSaving}} ms with saving",
    {
      classifier,
      classify: ms(timing.classify),
      withSaving: ms(timing.withSaving),
    },
  );
}

function serverLine(
  classifier: string,
  timing: ServerTiming | null,
  t: TFunction,
): string {
  if (timing === null) return unavailable(classifier, t);
  if (timing.classify === null || timing.withSaving === null) {
    return t(
      "classifyRust.timing.roundTrip",
      "{{classifier}}: {{roundTrip}} ms round trip",
      { classifier, roundTrip: ms(timing.roundTrip) },
    );
  }
  return t(
    "classifyRust.timing.withRoundTrip",
    "{{classifier}}: {{classify}} ms, {{withSaving}} ms with saving, {{roundTrip}} ms round trip",
    {
      classifier,
      classify: ms(timing.classify),
      withSaving: ms(timing.withSaving),
      roundTrip: ms(timing.roundTrip),
    },
  );
}
