import { Badge, Group, Stack, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { useLabelName } from "@editor/data/labelDisplay";
import {
  sameLabels,
  type FileVerdicts,
} from "@editor/services/classifyComparison";
import type { RulesVerdict } from "@editor/services/rulesClassifier";

/** Evidence lines shown for a verdict's winning label. */
const EVIDENCE_LINES = 4;
const TITLE_WIDTH = 150;

interface Props {
  files: FileVerdicts[];
}

export default function ClassifyRustResultsPanel({ files }: Props) {
  return (
    <Stack gap="md" data-testid="classify-rust-results">
      <Agreement files={files} />
      {files.map((file, index) => (
        <FileResult key={`${file.fileName}-${index}`} file={file} />
      ))}
    </Stack>
  );
}

/** How many of the files at least two classifiers gave a verdict for got the same labels from all of them. */
function Agreement({ files }: Props) {
  const { t } = useTranslation();
  const compared = files
    .map(sameLabels)
    .filter((same): same is boolean => same !== null);
  return (
    <Text size="sm" data-testid="classify-agreement">
      {t(
        "classifyRust.results.agreement",
        "Same labels for {{same}} of {{compared}} file(s)",
        {
          same: compared.filter(Boolean).length,
          compared: compared.length,
        },
      )}
    </Text>
  );
}

function FileResult({ file }: { file: FileVerdicts }) {
  const { t } = useTranslation();
  return (
    <Stack gap={4}>
      <Group gap="xs" wrap="nowrap">
        <Text size="sm" fw={600}>
          {file.fileName}
        </Text>
        <MatchBadge same={sameLabels(file)} />
      </Group>
      <Verdict
        title={t("classifyRust.results.typescript", "Current heuristic")}
        verdict={file.typescript}
      />
      <Verdict
        title={t("classifyRust.results.rustBrowser", "Rust (browser)")}
        verdict={file.rustBrowser}
      />
      <Verdict
        title={t("classifyRust.results.rustServer", "Rust (server, native)")}
        verdict={file.rustServer}
      />
      <Verdict
        title={t("classifyRust.results.rustServerWasm", "Rust (server, wasm)")}
        verdict={file.rustServerWasm}
      />
      <Evidence
        verdict={file.rustBrowser ?? file.rustServer ?? file.rustServerWasm}
      />
    </Stack>
  );
}

function MatchBadge({ same }: { same: boolean | null }) {
  const { t } = useTranslation();
  if (same === null) return null;
  return same ? (
    <Badge color="green" variant="light" size="sm">
      {t("classifyRust.results.same", "Same")}
    </Badge>
  ) : (
    <Badge color="red" variant="light" size="sm">
      {t("classifyRust.results.different", "Different")}
    </Badge>
  );
}

interface VerdictProps {
  title: string;
  /** Null when this classifier gave no verdict. */
  verdict: { labels: string[]; confidence: string } | null;
}

function Verdict({ title, verdict }: VerdictProps) {
  const { t } = useTranslation();
  const labelName = useLabelName();
  const summary =
    verdict === null
      ? t("classifyRust.results.unavailable", "no verdict")
      : t("classifyRust.results.confidence", "{{confidence}} confidence", {
          confidence: verdict.confidence,
        });
  return (
    <Group gap="xs" wrap="wrap">
      <Text size="sm" w={TITLE_WIDTH}>
        {title}
      </Text>
      {(verdict?.labels ?? []).map((label) => (
        <Badge key={label} variant="light" size="sm">
          {labelName(label)}
        </Badge>
      ))}
      <NoLabel labels={verdict?.labels ?? null} />
      <Text size="xs" c="dimmed">
        {summary}
      </Text>
    </Group>
  );
}

function NoLabel({ labels }: { labels: string[] | null }) {
  const { t } = useTranslation();
  if (labels === null || labels.length > 0) return null;
  return (
    <Text size="sm" c="dimmed">
      {t("classifyRust.results.noLabel", "No label")}
    </Text>
  );
}

/** Why the Rust classifier's top candidate scored as it did. */
function Evidence({ verdict }: { verdict: RulesVerdict | null }) {
  const top = verdict?.candidates[0];
  if (!top) return null;
  return (
    <Stack gap={0} pl={TITLE_WIDTH + 8}>
      {top.evidence.slice(0, EVIDENCE_LINES).map((line, index) => (
        <Text key={`${index}-${line}`} size="xs" c="dimmed">
          {line}
        </Text>
      ))}
    </Stack>
  );
}
