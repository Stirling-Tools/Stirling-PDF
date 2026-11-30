import { useState } from "react";
import { Badge, Box, Group, ScrollArea, Stack, Text } from "@mantine/core";
import { Tooltip } from "@editor/components/shared/Tooltip";
import { useTranslation } from "react-i18next";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { Icon, type IconName } from "@editor/ui/Icon";
import ToolStep from "@editor/components/tools/shared/ToolStep";
import type { SidebarTooltipContent } from "@editor/types/tips";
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
 * selection. Laid out as the collapsible steps every other tool uses.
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
  const [documentOpen, setDocumentOpen] = useState(true);
  const actions = useDocumentActions(store);
  const tips = useDocumentTips();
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
      <ToolStep
        title={t("pdfTextEditor.inspector.document", "Document")}
        showNumber={false}
        isCollapsed={!documentOpen}
        onCollapsedClick={() => setDocumentOpen((v) => !v)}
        headerTestId="pdf-editor-document-toggle"
        tooltip={tips}
      >
        <Stack gap="lg">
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
      </ToolStep>
    </Box>
  );
}

/** What each of the section's settings does, behind the step's (i). */
function useDocumentTips(): SidebarTooltipContent {
  const { t } = useTranslation();
  const tip = "pdfTextEditor.document.tooltip";
  return {
    header: { title: t(`${tip}.header`, "Document settings") },
    tips: [
      {
        title: t("pdfTextEditor.sidebar.rulers", "Rulers and guides"),
        description: t(
          `${tip}.rulersText`,
          "Rulers along the page edges, and guides that show when things line up as you move them.",
        ),
      },
      {
        title: t(`${tip}.lockedTitle`, "Locked items"),
        description: t(
          `${tip}.lockedText`,
          "Locked text and images can't be moved or changed. Unlock all frees every one of them.",
        ),
      },
      {
        title: t("pdfTextEditor.fonts.title", "Fonts"),
        description: t(
          `${tip}.fontsText`,
          "Every font the document uses, and how often. Standard and embedded fonts match anything you type. A subset holds only some letters, so new letters may look different.",
        ),
      },
      {
        title: t("pdfTextEditor.sidebar.textGrouping", "Text grouping"),
        description: t(
          `${tip}.groupingText`,
          "How the page's lines become text boxes. Changing this re-reads the document and clears undo history.",
        ),
        bullets: [
          t(
            `${tip}.groupingAuto`,
            "Auto: lines spaced evenly become one paragraph",
          ),
          t(`${tip}.groupingLine`, "Line: every line is its own text box"),
        ],
      },
      {
        title: t("pdfTextEditor.sidebar.textBoxWidth", "New text box width"),
        description: t(
          `${tip}.widthText`,
          "How a text box you add sizes itself as you type.",
        ),
        bullets: [
          t(
            `${tip}.widthGrow`,
            "Grow: the box widens as you type, up to the page edge",
          ),
          t(
            `${tip}.widthWrap`,
            "Wrap: the box keeps its width and flows onto new lines",
          ),
        ],
      },
    ],
  };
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
  const runs = pages.flatMap((p) => p.runs);
  if (fonts.length === 0) return null;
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
              uses={
                runs.filter(
                  (r) => pageFontKey(r.fontId, r.fontSubset) === font.key,
                ).length
              }
            />
          ))}
        </Stack>
      </ScrollArea.Autosize>
    </Stack>
  );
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
  const tone = withGaps.length > 0 ? "warn" : allConfirmedFull ? "ok" : "info";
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
    hint: "Included in this PDF. Anything you type will match.",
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
      <Tooltip content={name} arrow position="top">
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

/** The font's status as a tag, with everything known about the font on hover. */
function FontStatusTag({ font, name }: { font: PageFont; name: string }) {
  const { t } = useTranslation();
  const status = FONT_STATUS[font.status];
  const { known, missing } = font.coverage;
  const coverage = !known
    ? t(
        "pdfTextEditor.fonts.coverageUnknown",
        "Couldn't check which letters it has.",
      )
    : missing.length > 0
      ? t("pdfTextEditor.fonts.missing", "Missing: {{glyphs}}", {
          glyphs: formatMissing(missing),
        })
      : t("pdfTextEditor.fonts.allPresent", "Has every letter and number.");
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
