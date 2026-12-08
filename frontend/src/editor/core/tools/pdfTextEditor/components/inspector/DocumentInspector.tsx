import { Badge, Box, Group, ScrollArea, Stack, Text } from "@mantine/core";
import { Tooltip } from "@editor/components/shared/Tooltip";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { Icon, type IconName } from "@editor/ui/Icon";
import { ToolInfoTooltip } from "@editor/components/tools/shared/ToolInfoTooltip";
import { useDocumentActions } from "@editor/tools/pdfTextEditor/hooks/useDocumentActions";
import type { EditorStore } from "@editor/tools/pdfTextEditor/store/EditorStore";
import {
  analyzePageFonts,
  pageFontKey,
  UNNAMED_FONT,
  type PageFont,
} from "@editor/tools/pdfTextEditor/util/pageFonts";
import {
  ReadingSettings,
  RulersSetting,
} from "@editor/tools/pdfTextEditor/components/inspector/DocumentSettings";
import type {
  GroupingMode,
  PageSnapshot,
  WidthMode,
} from "@editor/tools/pdfTextEditor/types";

interface Props {
  store: EditorStore;
  pages: PageSnapshot[];
  groupingMode: GroupingMode;
  widthMode: WidthMode;
  showRulers: boolean;
  onSetGroupingMode: (mode: GroupingMode) => void;
  onSetWidthMode: (mode: WidthMode) => void;
  onSetShowRulers: (show: boolean) => void;
}

/**
 * The open document's fonts, locks and settings. Nothing here acts on the
 * selection. Always open, so its settings are one glance away.
 */
export function DocumentInspector({
  store,
  pages,
  groupingMode,
  widthMode,
  onSetGroupingMode,
  onSetWidthMode,
  showRulers,
  onSetShowRulers,
}: Props) {
  const { t } = useTranslation();
  const actions = useDocumentActions(store);
  return (
    <Box
      pt="xs"
      data-testid="pdf-editor-document-panel"
      style={{
        // With the step's own 0.5rem, headings line up with the sections above.
        paddingInline: "0.5rem",
        borderTop: "1px solid var(--mantine-color-default-border)",
      }}
    >
      <Box p="0.5rem">
        <Text fw={500} size="sm" mb="sm">
          {t("pdfTextEditor.inspector.document", "Document")}
        </Text>
        <Stack gap="lg" pl="sm">
          <RulersSetting
            showRulers={showRulers}
            onSetShowRulers={onSetShowRulers}
          />
          <LockedRow pages={pages} onUnlockAll={actions.unlockAll} />
          <FontsBlock pages={pages} />
          <ReadingSettings
            groupingMode={groupingMode}
            widthMode={widthMode}
            onSetGroupingMode={onSetGroupingMode}
            onSetWidthMode={onSetWidthMode}
          />
        </Stack>
      </Box>
    </Box>
  );
}

/** An icon button for a document-wide change, named by its tooltip. */
function ChangeButton({
  icon,
  label,
  onClick,
  testId,
}: {
  icon: IconName;
  label: string;
  onClick: () => void;
  testId: string;
}) {
  return (
    <Tooltip position="left" content={label} arrow>
      <ActionIcon
        size="sm"
        variant="secondary"
        accent="neutral"
        onClick={onClick}
        aria-label={label}
        data-testid={testId}
        style={{ flexShrink: 0 }}
      >
        <Icon name={icon} size={16} />
      </ActionIcon>
    </Tooltip>
  );
}

/** About four fonts; more scroll inside the list, so the panel itself never has to. */
const FONT_LIST_MAX_HEIGHT = "12rem";

/** Thin enough to fit in the panel's side margin. */
const FONT_LIST_SCROLLBAR = 6;

/** Every font in use, its status and how often it is used. */
function FontsBlock({ pages }: { pages: PageSnapshot[] }) {
  const { t } = useTranslation();
  // Pure: the font list AND coverage both come from snapshot data + the cmap
  // cache the loader primed during its serialized read.
  const fonts = analyzePageFonts(pages);
  if (fonts.length === 0) return null;
  const uses = new Map<string, number>();
  for (const page of pages)
    for (const run of page.runs) {
      const key = pageFontKey(run.fontId, run.fontSubset);
      uses.set(key, (uses.get(key) ?? 0) + 1);
    }
  return (
    <Stack gap="xs" data-testid="pdf-editor-fonts-panel">
      <Group gap="xs" wrap="nowrap" style={{ minWidth: 0 }}>
        <Text
          size="sm"
          fw={500}
          c="var(--c-text-muted)"
          style={{ whiteSpace: "nowrap" }}
        >
          {t("pdfTextEditor.fonts.title", "Fonts")} · {fonts.length}
        </Text>
        <ToolInfoTooltip
          title={t("pdfTextEditor.fonts.title", "Fonts")}
          label={t(
            "pdfTextEditor.document.tooltip.fontsText",
            "Every font the document uses, and how often. Standard fonts match anything you type. Embedded fonts match too, unless they are missing a letter. A subset holds only some letters, so new letters may look different.",
          )}
          ariaLabel={t("common.aboutField", "About {{field}}", {
            field: t("pdfTextEditor.fonts.title", "Fonts"),
          })}
        />
        <CoveragePill fonts={fonts} />
      </Group>
      <ScrollArea.Autosize
        mah={FONT_LIST_MAX_HEIGHT}
        type="auto"
        offsetScrollbars
        scrollbarSize={FONT_LIST_SCROLLBAR}
        // The scrollbar sits in the panel's margin, so the rows keep the
        // heading's width.
        style={{ marginRight: -FONT_LIST_SCROLLBAR }}
        // Nothing in the list takes focus, so the list does, to scroll by key.
        viewportProps={{ tabIndex: 0 }}
      >
        <Stack role="list" gap="sm">
          {fonts.map((font) => (
            <FontRow
              key={font.key}
              font={font}
              uses={uses.get(font.key) ?? 0}
            />
          ))}
        </Stack>
      </ScrollArea.Autosize>
    </Stack>
  );
}

function coverageTone(
  fontsWithGaps: number,
  allConfirmedFull: boolean,
): "warn" | "ok" | "info" {
  if (fontsWithGaps > 0) return "warn";
  if (allConfirmedFull) return "ok";
  return "info";
}

/** One pill for how well the fonts cover new typing, its detail on hover. */
function CoveragePill({ fonts }: { fonts: PageFont[] }) {
  const { t } = useTranslation();
  const withGaps = fonts.filter(
    (f) => f.coverage.known && f.coverage.missing.length > 0,
  );
  const allConfirmedFull = fonts.every(
    (f) => f.coverage.known && f.coverage.missing.length === 0,
  );
  const tone = coverageTone(withGaps.length, allConfirmedFull);
  const summary = {
    ok: {
      color: "green",
      label: t("pdfTextEditor.fonts.pill.ok", "All glyphs"),
      hint: t(
        "pdfTextEditor.fonts.compat.ok",
        "You can type any letter or number in these fonts.",
      ),
    },
    info: {
      color: "blue",
      label: t("pdfTextEditor.fonts.pill.info", "Embedded"),
      hint: t(
        "pdfTextEditor.fonts.compat.info",
        "New letters you type may look slightly different.",
      ),
    },
    warn: {
      color: "yellow",
      label: t("pdfTextEditor.fonts.pill.warn", "{{count}} with gaps", {
        count: withGaps.length,
      }),
      hint: t(
        "pdfTextEditor.fonts.compat.warnOther",
        "Some fonts are missing letters. Those will look slightly different when typed.",
      ),
    },
  }[tone];
  return (
    <Tooltip content={summary.hint} maxWidth={230} arrow position="left">
      <Badge
        size="xs"
        color={summary.color}
        variant="light"
        // Focusable so keyboard users can reach its explanation.
        tabIndex={0}
        style={{ cursor: "help" }}
        data-testid="pdf-editor-font-compat"
        data-compat={tone}
      >
        {summary.label}
      </Badge>
    </Tooltip>
  );
}

const FONT_STATUS: Record<
  PageFont["status"],
  { label: string; hint: string; color: string }
> = {
  standard: {
    label: "Standard",
    hint: "A common font. Anything you type will match.",
    color: "green",
  },
  embedded: {
    label: "Embedded",
    hint: "Included in this PDF. Letters it is missing will look different when typed.",
    color: "blue",
  },
  subset: {
    label: "Subset",
    hint: "Only part of this font is included. Some letters you type may look different.",
    color: "yellow",
  },
};

/** Compact list of missing a-zA-Z0-9, e.g. "q W 7" (capped for width). */
function formatMissing(missing: string[]): string {
  const shown = missing.slice(0, 12).join(" ");
  return missing.length > 12 ? `${shown} +${missing.length - 12}` : shown;
}

/** 1234 as "1.2K": a font used across a long document still fits its row. */
function compactCount(count: number, locale: string): string {
  return new Intl.NumberFormat(locale, { notation: "compact" }).format(count);
}

function FontRow({ font, uses }: { font: PageFont; uses: number }) {
  const { t, i18n } = useTranslation();
  const { known, missing } = font.coverage;
  const name =
    font.name === UNNAMED_FONT
      ? t("pdfTextEditor.document.unnamedFont", "Embedded font")
      : font.name;
  return (
    <Stack role="listitem" gap={2} style={{ minWidth: 0 }}>
      <Tooltip content={name} arrow position="left">
        <Text
          size="sm"
          style={{
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {name}
        </Text>
      </Tooltip>
      <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
        <FontStatusTag font={font} name={name} />
        <Text
          size="xs"
          c="dimmed"
          style={{
            minWidth: 0,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {t("pdfTextEditor.document.usedTimes", {
            defaultValue_one: "Used once",
            defaultValue_other: "Used {{uses}} times",
            count: uses,
            uses: compactCount(uses, i18n.language),
          })}
        </Text>
      </Group>
      {known && missing.length > 0 && (
        <Text
          size="xs"
          c="var(--c-warning-text)"
          data-testid="pdf-editor-font-missing"
        >
          {t("pdfTextEditor.fonts.missing", "Missing: {{glyphs}}", {
            glyphs: formatMissing(missing),
          })}
        </Text>
      )}
    </Stack>
  );
}

function coverageText(known: boolean, missing: string[], t: TFunction): string {
  if (!known) {
    return t(
      "pdfTextEditor.fonts.coverageUnknown",
      "Couldn't check which letters it has.",
    );
  }
  if (missing.length > 0) {
    return t("pdfTextEditor.fonts.missing", "Missing: {{glyphs}}", {
      glyphs: formatMissing(missing),
    });
  }
  return t("pdfTextEditor.fonts.allPresent", "Has every letter and number.");
}

/** The font's status as a tag, with everything known about the font on hover. */
function FontStatusTag({ font, name }: { font: PageFont; name: string }) {
  const { t } = useTranslation();
  const status = FONT_STATUS[font.status];
  const { known, missing } = font.coverage;
  const coverage = coverageText(known, missing, t);
  return (
    <Tooltip
      maxWidth={240}
      arrow
      position="left"
      content={
        <Stack gap={4}>
          <Text size="xs" fw={600}>
            {name}
          </Text>
          <Text size="xs">
            {t(`pdfTextEditor.fonts.status.${font.status}.hint`, status.hint)}
          </Text>
          <Text size="xs">{coverage}</Text>
        </Stack>
      }
    >
      <Badge
        size="xs"
        color={status.color}
        variant="light"
        tabIndex={0}
        style={{ cursor: "help", flexShrink: 0 }}
        data-testid={`pdf-editor-font-${font.status}`}
      >
        {t(`pdfTextEditor.fonts.status.${font.status}.label`, status.label)}
      </Badge>
    </Tooltip>
  );
}

/** How many items are locked, and a way to free them all. Absent when none are. */
function LockedRow({
  pages,
  onUnlockAll,
}: {
  pages: PageSnapshot[];
  onUnlockAll: () => void;
}) {
  const { t } = useTranslation();
  const locked =
    pages.flatMap((p) => p.runs).filter((r) => r.locked).length +
    pages.flatMap((p) => p.images).filter((i) => i.locked).length;
  if (locked === 0) return null;
  return (
    <Group
      justify="space-between"
      wrap="nowrap"
      gap="sm"
      data-testid="pdf-editor-document-locked"
    >
      <Group gap={8} wrap="nowrap">
        <Icon name="lock" size={16} style={{ color: "var(--c-text-muted)" }} />
        <Text size="sm">
          {t("pdfTextEditor.document.locked", {
            defaultValue: "{{count}} locked",
            count: locked,
          })}
        </Text>
        <ToolInfoTooltip
          title={t(
            "pdfTextEditor.document.tooltip.lockedTitle",
            "Locked items",
          )}
          label={t(
            "pdfTextEditor.document.tooltip.lockedText",
            "Locked text and images can't be moved or changed. Unlock all frees every one of them.",
          )}
          ariaLabel={t("common.aboutField", "About {{field}}", {
            field: t(
              "pdfTextEditor.document.tooltip.lockedTitle",
              "Locked items",
            ),
          })}
        />
      </Group>
      <ChangeButton
        icon="lock-open"
        label={t("pdfTextEditor.document.unlockAll", "Unlock all")}
        onClick={onUnlockAll}
        testId="pdf-editor-unlock-all"
      />
    </Group>
  );
}
