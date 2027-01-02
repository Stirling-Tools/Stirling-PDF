import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { Textarea } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Button } from "@editor/ui/Button";
import { Checkbox } from "@editor/ui/Checkbox";
import { Icon } from "@editor/ui/Icon";
import { Dropdown } from "@editor/ui/Dropdown";
import { isImeComposing } from "@editor/utils/imeComposition";
import {
  DESCRIBABLE_TYPES,
  isDescribableType,
  TEXT_BLOCK_TYPES,
  type DescribableType,
} from "@editor/tools/pdfTextEditor/model/PageStructure";
import { LanguagePicker } from "@editor/tools/pdfTextEditor/components/inspector/LanguagePicker";
import { FURNITURE } from "@editor/tools/pdfTextEditor/model/artifactKind";
import type { Controller } from "@editor/tools/pdfTextEditor/components/toolbar/toolbarShared";
import type { StructureType } from "@editor/tools/pdfTextEditor/model/structureTypes";
import {
  artifactName,
  typeName,
} from "@editor/tools/pdfTextEditor/components/inspector/TextAccessibilitySection";
import type { ReviewProgress } from "@editor/tools/pdfTextEditor/hooks/useAccessibilityProgress";
import type { CaptionLink } from "@editor/tools/pdfTextEditor/hooks/useCaptionLink";
import type {
  InnerTagsControl,
  TextDescriptionControl,
  TextLanguageControl,
} from "@editor/tools/pdfTextEditor/hooks/useTextAccessibility";
import { selectReviewItem } from "@editor/tools/pdfTextEditor/hooks/useAccessibilityProgress";
import type { EditorStore } from "@editor/tools/pdfTextEditor/store/EditorStore";
import {
  reviewMode,
  useReviewMode,
} from "@editor/tools/pdfTextEditor/store/reviewMode";
import {
  canBeArtifact,
  canTypeText,
  type TextTag,
  type TextTagChoice,
} from "@editor/tools/pdfTextEditor/util/textAccessibility";
import {
  nextTodo,
  reviewItems,
} from "@editor/tools/pdfTextEditor/util/accessibilityProgress";
import {
  isFocusInContentEditable,
  isModalOpen,
} from "@editor/tools/pdfTextEditor/util/dom";
import {
  reviewCard,
  subscribeCardHold,
  reviewItemElement,
} from "@editor/tools/pdfTextEditor/util/reviewCardScroll";
import type { ReviewItem } from "@editor/tools/pdfTextEditor/util/accessibilityProgress";
import type { AnnotationAccessibility } from "@editor/tools/pdfTextEditor/util/annotationAccessibility";
import { ReviewStepper } from "@editor/tools/pdfTextEditor/components/review/ReviewStepper";
import { ContentsQuestion } from "@editor/tools/pdfTextEditor/components/review/ContentsQuestion";
import { ListQuestion } from "@editor/tools/pdfTextEditor/components/review/ListQuestion";
import { TableQuestion } from "@editor/tools/pdfTextEditor/components/review/TableQuestion";
import { PAGES_PAST_INSET_ATTR } from "@editor/components/viewer/usePagesPastInset";
import "@editor/tools/pdfTextEditor/components/review/review.css";

const CARD_WIDTH = 300;
const GAP_PX = 12;
/** The column the viewer clears beside its pages for the card: its width and a gap either side. */
export const REVIEW_COLUMN_REM = (CARD_WIDTH + GAP_PX * 2) / 16;
/** The types most text is, in key order 1-8. */
const QUICK_TYPES = (
  ["P", "H1", "H2", "H3", "Quote", "Note", "Code", "Formula"] as const
).filter((type) => (TEXT_BLOCK_TYPES as readonly string[]).includes(type));
/** Every other type whole text can be, behind More so the card keeps one row of keyed chips. */
const MORE_TYPES = TEXT_BLOCK_TYPES.filter(
  (type) => !(QUICK_TYPES as readonly string[]).includes(type),
);

interface Props {
  store: EditorStore;
  controller: Controller;
  review: ReviewProgress;
}

/**
 * The review in one card beside the pages: the way through what is left, then the
 * selected item's tag choices. It sits level with the item, sticking to the viewer's top or bottom.
 */
export function QuickTagCard({ store, controller, review }: Props) {
  const { t } = useTranslation();
  const { autoAdvance, showAllTags } = useReviewMode();
  const item = review.current;
  const frame = useViewerFrame();
  const top = useCardTop(item, frame);
  useCardOpen();
  const [cardHeight, setCardHeight] = useState(0);
  const focusOnOpen = useFocusOnOpen();
  const measureCard = (el: HTMLDivElement | null) => {
    if (!el) return;
    focusOnOpen(el);
    reviewCard.top = el.getBoundingClientRect().top;
    if (el.offsetHeight !== cardHeight) setCardHeight(el.offsetHeight);
  };
  useHiddenPageScrollbar();

  /** Moves on from the last selected item, so tagging several at once continues after them. */
  const advance = () => {
    const doc = store.document;
    if (!doc) return;
    const { runIds, imageIds, shapeIds, annotationId } = store.selection.value;
    const selected = new Set([
      ...runIds,
      ...imageIds,
      ...shapeIds,
      annotationId,
    ]);
    const fresh = reviewItems(doc, store.getState().pages);
    const last = [...fresh]
      .reverse()
      .find((i) => (i.shapeIds ?? [i.id]).some((id) => selected.has(id)));
    if (!last) return;
    const next = nextTodo(fresh, last.id);
    if (next) selectReviewItem(store, next);
  };
  const afterTag = () => {
    if (reviewMode.get().autoAdvance) advance();
  };
  const applyText = (choice: TextTagChoice) => {
    controller.onSetTextTag(choice);
    // A formula is only done once described, which the card asks for next.
    if (typeof choice === "string" && isDescribableType(choice)) return;
    afterTag();
  };
  const description = controller.textDescription;

  const tag = controller.textTag;
  // The tag applies to every selected block, as the inspector's picker does.
  const multiText = !item && tag !== null && controller.selectionCount > 1;
  const asksText = (item?.kind === "text" || multiText) && tag !== null;
  const typed = tag ? canTypeText(tag) : false;
  const textChoices = textTypeChoices(tag, controller, typed);
  const moreTextChoices = MORE_TYPES.map((type) =>
    typeChoice(tag, type, typed),
  );
  const artifactable = tag ? canBeArtifact(tag) : false;
  const inTaggedTable = controller.table?.kind === "tagged";
  const imageA11y =
    item?.kind === "image" ? controller.imageAccessibility : null;
  const annotationA11y = editableAnnotation(
    item,
    controller.annotationAccessibility,
  );
  const toggleImageDecorative = () => {
    if (!imageA11y) return;
    const decorative = imageA11y.kind === "decorative";
    controller.onSetImageDecorative(!decorative);
    if (!decorative) afterTag();
  };
  // Shapes read as one graphic, whether or not they are a figure the review lists.
  const graphicA11y =
    !item || item.kind === "graphic" ? controller.graphicAccessibility : null;
  const toggleGraphicDecorative = () => {
    if (!graphicA11y) return;
    const decorative = graphicA11y.kind === "decorative";
    controller.onSetGraphicDecorative(!decorative);
    if (!decorative) afterTag();
  };
  useTagKeys(
    tagKeyBinding({
      asksText,
      textChoices,
      artifactable,
      applyText,
      imageA11y,
      toggleImageDecorative,
      graphicA11y,
      toggleGraphicDecorative,
    }),
  );

  if (!frame || top === null) return null;
  const { viewer, columnLeft } = frame;
  const minTop = viewer.top + GAP_PX;
  const maxTop = Math.max(minTop, viewer.bottom - cardHeight - GAP_PX);
  const cardTop = Math.min(Math.max(top, minTop), maxTop);

  return createPortal(
    <div
      className="review-card"
      ref={measureCard}
      style={{
        left: columnLeft + GAP_PX,
        top: cardTop,
        width: CARD_WIDTH,
        maxHeight: viewer.height - GAP_PX * 2,
      }}
      role="region"
      aria-label={t("pdfTextEditor.review.card.label", "Accessibility review")}
      tabIndex={-1}
      data-testid="pdf-editor-quick-tag"
      // A press here must not reach the page, which would clear the selection.
      onPointerDown={(e) => e.stopPropagation()}
    >
      <ReviewStepper review={review} />

      <SelectionSummary
        multiText={multiText}
        hasItem={!!item}
        selectionCount={controller.selectionCount}
        graphicShapeCount={graphicA11y ? controller.graphicShapeIds.length : 0}
      />
      {controller.captionLink && (
        <CaptionLinkButton link={controller.captionLink} />
      )}

      {asksText && tag && (
        <>
          {controller.table && <TableQuestion control={controller.table} />}
          {controller.contents && (
            <ContentsQuestion control={controller.contents} />
          )}
          {controller.list && <ListQuestion control={controller.list} />}
          <TextTypeChips
            choices={textChoices}
            more={moreTextChoices}
            enabled={typed}
            inTaggedTable={inTaggedTable}
            onPick={applyText}
          />
          {description && (
            <TextDescriptionQuestion
              // A changed description (Undo) restarts the draft from it.
              key={`${item?.id}:${description.type}:${description.description ?? ""}`}
              control={description}
              onDescribe={(text) => {
                description.onSet(text);
                afterTag();
              }}
            />
          )}
          {controller.textUntaggedLinks && (
            <Button
              size="sm"
              variant="secondary"
              accent="neutral"
              leftSection={<Icon name="link" size={16} />}
              onClick={controller.textUntaggedLinks.onTag}
              data-fix-target="link"
              data-testid="pdf-editor-quick-tag-links"
            >
              {t("pdfTextEditor.inspector.accessibility.tagLinks", "Tag link", {
                count: controller.textUntaggedLinks.count,
              })}
            </Button>
          )}
          {controller.textUndescribedLinks && (
            <Button
              size="sm"
              variant="secondary"
              accent="neutral"
              leftSection={<Icon name="link" size={16} />}
              onClick={controller.textUndescribedLinks.onDescribe}
              data-fix-target="link"
              data-testid="pdf-editor-quick-tag-describe-links"
            >
              {t(
                "pdfTextEditor.inspector.accessibility.describeLinks",
                "Describe link",
                {
                  count: controller.textUndescribedLinks.count,
                },
              )}
            </Button>
          )}
          <IgnoredChips
            tag={tag}
            enabled={artifactable}
            inTaggedTable={inTaggedTable}
            onPick={applyText}
          />
          <SelectedTextLanguageQuestion
            inner={controller.textInner}
            block={controller.textLanguage}
          />
        </>
      )}

      {imageA11y && (
        <ImageQuestion
          key={`image-${item?.id}`}
          kind="image"
          accessibility={imageA11y}
          onSave={controller.onSetImageDescription}
          onSetType={controller.onSetImageType}
          onDone={afterTag}
          onDecorative={toggleImageDecorative}
        />
      )}

      {graphicA11y && (
        <ImageQuestion
          // A pending draft belongs to the shapes it was typed for.
          key={`graphic-${controller.graphicShapeIds.join(",")}`}
          kind="graphic"
          accessibility={graphicA11y}
          onSave={controller.onSetGraphicDescription}
          onSetType={controller.onSetGraphicType}
          onDone={afterTag}
          onDecorative={toggleGraphicDecorative}
        />
      )}

      <AnnotationQuestion
        key={`annotation-${item?.id}`}
        accessibility={annotationA11y}
        onTag={controller.onTagAnnotation}
        onSave={controller.onSetAnnotationDescription}
        onDone={afterTag}
      />

      <footer className="review-card__foot">
        <Checkbox
          checked={autoAdvance}
          onChange={(e) =>
            reviewMode.set({ autoAdvance: e.currentTarget.checked })
          }
          label={t(
            "pdfTextEditor.review.card.autoAdvance",
            "Go to the next item after tagging",
          )}
        />
        <Checkbox
          checked={showAllTags}
          onChange={(e) =>
            reviewMode.set({ showAllTags: e.currentTarget.checked })
          }
          label={t(
            "pdfTextEditor.review.card.showAllTags",
            "Show tags on every block",
          )}
          data-testid="pdf-editor-review-show-all-tags"
        />
      </footer>
    </div>,
    document.body,
  );
}

interface TextChipsProps {
  tag: TextTag;
  enabled: boolean;
  /** In a tagged table a cell's own text takes its tag from the cell, so chips it cannot use are left out. */
  inTaggedTable: boolean;
  onPick: (choice: TextTagChoice) => void;
}

function SelectionSummary({
  multiText,
  hasItem,
  selectionCount,
  graphicShapeCount,
}: {
  multiText: boolean;
  hasItem: boolean;
  selectionCount: number;
  /** Shapes selected as one graphic; 0 when the selection is not one. */
  graphicShapeCount: number;
}) {
  const { t } = useTranslation();
  if (multiText) {
    return (
      <header className="review-card__head">
        <span className="review-card__status">
          {t("pdfTextEditor.review.card.selectedCount", {
            count: selectionCount,
            defaultValue_one: "{{count}} block selected",
            defaultValue_other: "{{count}} blocks selected",
          })}
        </span>
      </header>
    );
  }
  if (graphicShapeCount > 1) {
    return (
      <header className="review-card__head">
        <span className="review-card__status">
          {t("pdfTextEditor.review.card.shapesSelected", {
            count: graphicShapeCount,
            defaultValue_one: "{{count}} shape selected",
            defaultValue_other:
              "{{count}} shapes selected, read as one graphic",
          })}
        </span>
      </header>
    );
  }
  if (!hasItem && graphicShapeCount === 0) {
    return (
      <p className="review-card__hint">
        {t(
          "pdfTextEditor.review.card.pickHint",
          "Click a block, an image or a shape on the page, or press the arrow to go to the next one still to tag. Shift-click to tag several at once: shapes selected together are tagged as one graphic.",
        )}
      </p>
    );
  }
  return null;
}

interface TextTypeChoice {
  type: StructureType;
  active: boolean;
  enabled: boolean;
}

/** The text types in key order: the usual ones, then Caption where the text can be one or already is. */
function textTypeChoices(
  tag: TextTag | null,
  controller: Controller,
  typed: boolean,
): TextTypeChoice[] {
  const choices = QUICK_TYPES.map((type) => typeChoice(tag, type, typed));
  const caption = typeChoice(tag, "Caption", controller.textCanCaption);
  if (caption.enabled || caption.active) choices.push(caption);
  return choices;
}

function typeChoice(
  tag: TextTag | null,
  type: StructureType,
  enabled: boolean,
): TextTypeChoice {
  const active = tag?.kind === "tagged" && tag.block.type === type;
  return { type, active, enabled };
}

function TextTypeChips({
  choices,
  more,
  enabled,
  inTaggedTable,
  onPick,
}: Omit<TextChipsProps, "tag"> & {
  choices: readonly TextTypeChoice[];
  more: readonly TextTypeChoice[];
}) {
  const { t } = useTranslation();
  if (inTaggedTable && !enabled) return null;
  return (
    <>
      <p className="review-card__label">
        {t("pdfTextEditor.review.card.textType", "Text type")}
      </p>
      <div className="review-card__chips" data-fix-target="untagged heading">
        {choices.map((choice, i) => (
          <button
            key={choice.type}
            type="button"
            className="review-chip"
            data-active={choice.active}
            aria-pressed={choice.active}
            disabled={!choice.enabled}
            onClick={() => onPick(choice.type)}
          >
            {typeName(t, choice.type)}
            {i < 9 && <kbd>{i + 1}</kbd>}
          </button>
        ))}
        {more.length > 0 && <MoreTypesChip choices={more} onPick={onPick} />}
      </div>
    </>
  );
}

/** The types behind More; it names the one the text is, when it is one of them. */
function MoreTypesChip({
  choices,
  onPick,
}: {
  choices: readonly TextTypeChoice[];
  onPick: (choice: TextTagChoice) => void;
}) {
  const { t } = useTranslation();
  const active = choices.find((choice) => choice.active);
  return (
    <Dropdown.Root align="start">
      <Dropdown.Trigger>
        <button
          type="button"
          className="review-chip"
          data-active={!!active}
          disabled={!choices.some((choice) => choice.enabled)}
          data-testid="pdf-editor-quick-tag-more"
        >
          {active
            ? typeName(t, active.type)
            : t("pdfTextEditor.review.card.moreTypes", "More")}
          <Icon name="chevron-down" size={14} />
        </button>
      </Dropdown.Trigger>
      <Dropdown.Menu className="review-card__menu" autoFocus>
        {choices.map((choice) => (
          <Dropdown.Item
            key={choice.type}
            active={choice.active}
            disabled={!choice.enabled}
            onSelect={() => onPick(choice.type)}
          >
            {typeName(t, choice.type)}
          </Dropdown.Item>
        ))}
      </Dropdown.Menu>
    </Dropdown.Root>
  );
}

/** Goes from the selected caption to what it captions, or from a Figure or Table to its caption. */
function CaptionLinkButton({ link }: { link: CaptionLink }) {
  const { t } = useTranslation();
  return (
    <Button
      size="sm"
      variant="secondary"
      accent="neutral"
      leftSection={<Icon name="arrow-right" size={16} />}
      onClick={link.onGo}
      data-testid="pdf-editor-quick-tag-caption-link"
    >
      {captionLinkLabel(t, link.to)}
    </Button>
  );
}

function captionLinkLabel(t: TFunction, to: CaptionLink["to"]): string {
  switch (to) {
    case "figure":
      return t("pdfTextEditor.review.card.goToFigure", "Go to figure");
    case "table":
      return t("pdfTextEditor.review.card.goToTable", "Go to table");
    case "caption":
      return t("pdfTextEditor.review.card.goToCaption", "Go to caption");
  }
}

function IgnoredChips({ tag, enabled, inTaggedTable, onPick }: TextChipsProps) {
  const { t } = useTranslation();
  if (inTaggedTable && !enabled) return null;
  return (
    <>
      <p className="review-card__label">
        {t("pdfTextEditor.review.card.ignored", "Ignored by screen readers")}
      </p>
      <div className="review-card__chips">
        {[null, ...FURNITURE].map((furniture) => (
          <button
            key={furniture ?? "decorative"}
            type="button"
            className="review-chip review-chip--quiet"
            data-active={tag.kind === "artifact" && tag.furniture === furniture}
            aria-pressed={
              tag.kind === "artifact" && tag.furniture === furniture
            }
            disabled={!enabled}
            onClick={() => onPick({ artifact: furniture })}
          >
            {artifactName(t, furniture)}
            {furniture === null && <kbd>D</kbd>}
          </button>
        ))}
      </div>
    </>
  );
}

/** What screen readers read out in place of the formula or figure the selected text makes up. */
function TextDescriptionQuestion({
  control,
  onDescribe,
}: {
  control: TextDescriptionControl;
  onDescribe: (text: string) => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState(control.description ?? "");
  const label = descriptionLabel(t, control.type);
  return (
    <>
      <p className="review-card__label">{label}</p>
      <Textarea
        aria-label={label}
        autosize
        minRows={2}
        maxRows={5}
        value={text}
        placeholder={descriptionPlaceholder(t, control.type)}
        onChange={(e) => setText(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (isImeComposing(e)) return;
          if (e.key === "Enter" && !e.shiftKey && text.trim()) {
            e.preventDefault();
            onDescribe(text.trim());
          }
        }}
        data-testid="pdf-editor-quick-tag-text-description"
      />
      <div className="review-card__row">
        <Button
          size="sm"
          variant="primary"
          disabled={!text.trim()}
          onClick={() => onDescribe(text.trim())}
        >
          {t("pdfTextEditor.review.card.saveDescription", "Save description")}
        </Button>
      </div>
    </>
  );
}

/**
 * The language of the selected text: of the words selected inside a block, as
 * the span they already are or a new one, else of the selected blocks
 * themselves. Shown while either can take one.
 */
function SelectedTextLanguageQuestion({
  inner,
  block,
}: {
  inner: InnerTagsControl;
  block: TextLanguageControl | null;
}) {
  const { t } = useTranslation();
  const active = inner.active;
  const span = active === null ? null : inner.tags[active];
  const onPick = inner.onLanguageSelection;
  const words = span?.languageEditable || onPick ? span : undefined;
  if (words === undefined && !block) return null;
  const label = t(
    "pdfTextEditor.inspector.language.selectedText",
    "Selected text language",
  );
  const placeholder = t(
    "pdfTextEditor.inspector.language.placeholder",
    "Select language",
  );
  return (
    <>
      <p className="review-card__label">{label}</p>
      {words !== undefined ? (
        <LanguagePicker
          key={words?.key ?? "new"}
          own={words?.language.own ?? null}
          inherited={words?.language.inherited ?? null}
          placeholder={placeholder}
          onChange={(lang) => {
            if (words?.languageEditable && active !== null) {
              inner.onSetLanguage(active, lang);
            } else if (lang) onPick?.(lang);
          }}
          label={label}
          testId="pdf-editor-quick-tag-selected-language"
        />
      ) : (
        block && (
          <LanguagePicker
            key="block"
            own={block.language?.own ?? null}
            inherited={block.language?.inherited ?? null}
            placeholder={
              block.language
                ? placeholder
                : t("pdfTextEditor.inspector.language.mixed", "Mixed")
            }
            onChange={block.onSet}
            label={label}
            testId="pdf-editor-quick-tag-block-language"
          />
        )
      )}
    </>
  );
}

function descriptionLabel(t: TFunction, type: DescribableType | null): string {
  return type === "Formula"
    ? t("pdfTextEditor.review.card.readAloudAs", "Read aloud as")
    : t("pdfTextEditor.review.card.description", "Description");
}

function descriptionPlaceholder(
  t: TFunction,
  type: DescribableType,
): string | undefined {
  return type === "Formula"
    ? t(
        "pdfTextEditor.review.card.formulaPlaceholder",
        "For example: x squared plus one",
      )
    : t("pdfTextEditor.review.card.imagePlaceholder", "Describe the image");
}

function imageDescription(
  accessibility: NonNullable<Controller["imageAccessibility"]>,
): string {
  return accessibility.kind === "describable"
    ? (accessibility.description ?? "")
    : "";
}

/** Waits this long after the last keystroke before saving a description. */
const DESCRIPTION_SAVE_MS = 500;

/**
 * Describes the image, saving as the user types; Enter saves and moves on. Keyed by
 * the image, so a pending save is flushed to the image it was typed for.
 */
/**
 * The type, description and decorative choices for an image, or for shapes
 * read as one graphic, which take the same tags.
 */
function ImageQuestion({
  kind,
  accessibility,
  onSave,
  onSetType,
  onDone,
  onDecorative,
}: {
  kind: "image" | "graphic";
  accessibility: NonNullable<Controller["imageAccessibility"]>;
  onSave: (text: string) => void;
  onSetType: (type: DescribableType) => void;
  onDone: () => void;
  onDecorative: () => void;
}) {
  const { t } = useTranslation();
  const stored = imageDescription(accessibility);
  const [text, setText] = useState(stored);
  const draft = useDebouncedSave(stored, onSave);
  // A description changed elsewhere (Undo) replaces the draft, unless it is the one just saved.
  useEffect(() => {
    if (draft.adopt(stored)) setText(stored);
  }, [stored, draft]);
  const describable = accessibility.kind === "describable";
  const decorative = accessibility.kind === "decorative";
  const type = describable ? accessibility.type : null;
  const label = descriptionLabel(t, type);
  return (
    <>
      {accessibility.kind === "blocked" && (
        <p
          className="review-card__hint"
          data-testid="pdf-editor-quick-tag-blocked"
        >
          {blockedMessage(t, accessibility)}
        </p>
      )}
      <p className="review-card__label">
        {kind === "image"
          ? t("pdfTextEditor.review.card.imageType", "Image type")
          : t("pdfTextEditor.review.card.graphicType", "Graphic type")}
      </p>
      {/* An image of an equation is a Formula, which screen readers announce as math. */}
      <div className="review-card__chips">
        {DESCRIBABLE_TYPES.map((option) => (
          <button
            key={option}
            type="button"
            className="review-chip"
            data-active={type === option}
            aria-pressed={type === option}
            disabled={!describable}
            onClick={() => onSetType(option)}
            data-testid={`pdf-editor-quick-tag-${kind}-type-${option}`}
          >
            {typeName(t, option)}
          </button>
        ))}
      </div>
      <p className="review-card__label">{label}</p>
      <Textarea
        aria-label={label}
        autosize
        minRows={2}
        maxRows={5}
        value={text}
        disabled={!describable}
        placeholder={
          kind === "graphic" && type !== "Formula"
            ? t(
                "pdfTextEditor.review.card.graphicPlaceholder",
                "Describe what the graphic shows",
              )
            : descriptionPlaceholder(t, type ?? "Figure")
        }
        onChange={(e) => {
          setText(e.currentTarget.value);
          draft.schedule(e.currentTarget.value.trim());
        }}
        onBlur={draft.flush}
        onKeyDown={(e) => {
          if (isImeComposing(e)) return;
          if (e.key === "Enter" && !e.shiftKey && text.trim()) {
            e.preventDefault();
            draft.flush();
            onDone();
          }
        }}
        data-autofocus
        data-testid={
          kind === "image"
            ? "pdf-editor-quick-tag-description"
            : "pdf-editor-quick-tag-graphic-description"
        }
        data-fix-target={kind === "image" ? "untagged image" : "untagged"}
      />
      <p className="review-card__label">
        {t("pdfTextEditor.review.card.ignored", "Ignored by screen readers")}
      </p>
      <div className="review-card__chips">
        <button
          type="button"
          className="review-chip review-chip--quiet"
          data-active={decorative}
          aria-pressed={decorative}
          disabled={!canToggleDecorative(accessibility)}
          onClick={() => {
            draft.cancel();
            onDecorative();
          }}
          data-testid={
            kind === "image"
              ? "pdf-editor-quick-tag-decorative"
              : "pdf-editor-quick-tag-graphic-decorative"
          }
        >
          {artifactName(t, null)}
          <kbd>D</kbd>
        </button>
      </div>
    </>
  );
}

type EditableAnnotation = Extract<
  AnnotationAccessibility,
  { kind: "editable" }
>;

/** The selected form field's or comment's accessibility while it is the review's item; null otherwise. */
function editableAnnotation(
  item: ReviewItem | null,
  accessibility: AnnotationAccessibility | null,
): EditableAnnotation | null {
  if (item?.kind !== "formField" && item?.kind !== "comment") return null;
  return accessibility?.kind === "editable" ? accessibility : null;
}

/** Tags a form field or comment and edits what a screen reader announces it by; nothing without one. */
function AnnotationQuestion({
  accessibility,
  ...handlers
}: {
  accessibility: EditableAnnotation | null;
  onTag: () => void;
  onSave: (text: string) => void;
  onDone: () => void;
}) {
  if (!accessibility) return null;
  return (
    <EditableAnnotationQuestion accessibility={accessibility} {...handlers} />
  );
}

/**
 * Saves the description as the user types, which tags an untagged one too;
 * Enter saves, tags and moves on. Keyed by the item, as ImageQuestion is.
 */
function EditableAnnotationQuestion({
  accessibility,
  onTag,
  onSave,
  onDone,
}: {
  accessibility: EditableAnnotation;
  onTag: () => void;
  onSave: (text: string) => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const stored = accessibility.description ?? "";
  const [text, setText] = useState(stored);
  const draft = useDebouncedSave(stored, onSave);
  useEffect(() => {
    if (draft.adopt(stored)) setText(stored);
  }, [stored, draft]);
  // Saving a description tags an untagged one, so only an unchanged or empty one needs tagging here.
  const tag = () => {
    const saved = draft.flush();
    if (!accessibility.tagged && (!saved || !text.trim())) onTag();
  };
  const label = descriptionLabel(t, null);
  const form = accessibility.holder === "Form";
  return (
    <>
      <p className="review-card__label">
        {t("pdfTextEditor.review.card.annotationTag", "Tag")}
      </p>
      <div className="review-card__chips">
        <button
          type="button"
          className="review-chip"
          data-active={accessibility.tagged}
          aria-pressed={accessibility.tagged}
          disabled={accessibility.tagged}
          onClick={() => {
            tag();
            if (text.trim()) onDone();
          }}
          data-testid="pdf-editor-quick-tag-annotation"
        >
          {typeName(t, accessibility.holder)}
        </button>
      </div>
      <p className="review-card__label">{label}</p>
      <Textarea
        aria-label={label}
        autosize
        minRows={2}
        maxRows={5}
        value={text}
        placeholder={
          form
            ? t(
                "pdfTextEditor.review.card.formFieldPlaceholder",
                "For example: Email address",
              )
            : t(
                "pdfTextEditor.review.card.commentPlaceholder",
                "Describe the comment",
              )
        }
        onChange={(e) => {
          setText(e.currentTarget.value);
          draft.schedule(e.currentTarget.value.trim());
        }}
        onBlur={draft.flush}
        onKeyDown={(e) => {
          if (isImeComposing(e)) return;
          if (e.key === "Enter" && !e.shiftKey && text.trim()) {
            e.preventDefault();
            tag();
            onDone();
          }
        }}
        data-autofocus
        data-testid="pdf-editor-quick-tag-annotation-description"
        data-fix-target={`untagged ${form ? "formField" : "annotation"}`}
      />
    </>
  );
}

/** Whether the image's Decorative chip can be pressed: to mark it, or to unmark it. */
function canToggleDecorative(
  accessibility: NonNullable<Controller["imageAccessibility"]>,
): boolean {
  switch (accessibility.kind) {
    case "describable":
      return accessibility.canBeDecorative;
    case "decorative":
      return accessibility.canUndecorate;
    case "blocked":
      return false;
  }
}

/**
 * Saves the latest text a moment after the last change, and at once on flush or
 * unmount. Each schedule holds the `save` of the render that made it, so a flush
 * after the selection moves still writes to the item the text was typed for.
 */
function useDebouncedSave(stored: string, save: (text: string) => void) {
  const currentSave = useRef(save);
  currentSave.current = save;
  const [draft] = useState(() => {
    let saved = stored;
    let pending: { text: string; save: (text: string) => void } | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const cancel = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      pending = null;
    };
    /** True when it saved, false when nothing new was pending. */
    const flush = (): boolean => {
      const next = pending;
      cancel();
      if (!next || next.text === saved) return false;
      saved = next.text;
      next.save(next.text);
      return true;
    };
    return {
      flush,
      cancel,
      /** True when `text` is not what this draft last saved, and takes it as saved. */
      adopt(text: string): boolean {
        if (text === saved) return false;
        saved = text;
        cancel();
        return true;
      },
      schedule(text: string) {
        if (timer !== null) clearTimeout(timer);
        pending = { text, save: currentSave.current };
        timer = setTimeout(flush, DESCRIPTION_SAVE_MS);
      },
    };
  });
  useEffect(
    () => () => {
      draft.flush();
    },
    [draft],
  );
  return draft;
}

/** Why an image's description can't be changed here. */
function blockedMessage(
  t: TFunction,
  accessibility: Extract<
    NonNullable<Controller["imageAccessibility"]>,
    { kind: "blocked" }
  >,
): string {
  switch (accessibility.blocker) {
    case "untagged":
      return accessibility.documentTagged
        ? t(
            "pdfTextEditor.inspector.accessibility.untaggedImage",
            "Can't be tagged here",
          )
        : t(
            "pdfTextEditor.inspector.accessibility.untaggedDocument",
            "Document has no tags",
          );
    case "not-figure":
      return t(
        "pdfTextEditor.inspector.accessibility.notFigure",
        "Tagged as part of the text",
      );
    case "mixed":
      return t(
        "pdfTextEditor.inspector.accessibility.mixedGraphic",
        "This file tags these shapes separately, so they can't share one description",
      );
    case "encrypted":
      return t(
        "pdfTextEditor.inspector.accessibility.encrypted",
        "Tags can't be edited in an encrypted file",
      );
    case "unreadable":
      return t(
        "pdfTextEditor.inspector.accessibility.unreadable",
        "This file's tags can't be edited",
      );
  }
}

/**
 * Moves focus into the card the first time it shows, unless the user is typing
 * somewhere or focus is in a region marked `data-holds-focus`.
 */
function useFocusOnOpen(): (card: HTMLElement) => void {
  const focused = useRef(false);
  return (card) => {
    if (focused.current) return;
    focused.current = true;
    const active = document.activeElement;
    if (
      isFocusInContentEditable() ||
      active?.closest(
        "input, textarea, select, [role='combobox'], [data-holds-focus]",
      )
    )
      return;
    card.focus({ preventScroll: true });
  };
}

interface TagKeyBinding {
  choices: readonly TextTagChoice[];
  /** Null while the item's tag can't be chosen. */
  pick: ((choice: TextTagChoice) => void) | null;
  /** Null while the item can't be made decorative. */
  decorative: (() => void) | null;
}

function tagKeyBinding({
  asksText,
  textChoices,
  artifactable,
  applyText,
  imageA11y,
  toggleImageDecorative,
  graphicA11y,
  toggleGraphicDecorative,
}: {
  asksText: boolean;
  textChoices: readonly TextTypeChoice[];
  artifactable: boolean;
  applyText: (choice: TextTagChoice) => void;
  imageA11y: Controller["imageAccessibility"] | null;
  toggleImageDecorative: () => void;
  graphicA11y: Controller["graphicAccessibility"] | null;
  toggleGraphicDecorative: () => void;
}): TagKeyBinding | null {
  if (asksText) {
    const enabled = new Set<TextTagChoice>(
      textChoices.filter((c) => c.enabled).map((c) => c.type),
    );
    return {
      choices: textChoices.map((c) => c.type),
      pick:
        enabled.size > 0
          ? (choice) => {
              if (enabled.has(choice)) applyText(choice);
            }
          : null,
      decorative: artifactable ? () => applyText({ artifact: null }) : null,
    };
  }
  if (imageA11y) {
    return {
      choices: [],
      pick: null,
      decorative: canToggleDecorative(imageA11y) ? toggleImageDecorative : null,
    };
  }
  if (graphicA11y) {
    return {
      choices: [],
      pick: null,
      decorative: canToggleDecorative(graphicA11y)
        ? toggleGraphicDecorative
        : null,
    };
  }
  return null;
}

/** Number keys pick the matching text tag and D toggles decorative, unless the user is typing. */
function useTagKeys(binding: TagKeyBinding | null): void {
  useEffect(() => {
    if (!binding) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target instanceof Element ? e.target : null;
      if (
        isFocusInContentEditable() ||
        isModalOpen() ||
        target?.closest("input, textarea, select, [role='combobox']")
      )
        return;
      const digit = Number(e.key);
      if (
        binding.pick &&
        Number.isInteger(digit) &&
        digit >= 1 &&
        digit <= binding.choices.length
      ) {
        e.preventDefault();
        binding.pick(binding.choices[digit - 1]);
      } else if (binding.decorative && (e.key === "d" || e.key === "D")) {
        e.preventDefault();
        binding.decorative();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [binding]);
}

interface ViewerFrame {
  /** The pages' scroller on screen. */
  viewer: DOMRect;
  /** Where the card's column starts: beside the pages, or inside the viewer while they run under it. */
  columnLeft: number;
}

/**
 * The viewer and its pages on screen, kept current through scrolling, zoom, sidebars
 * and remounts. The viewer alone places the card until new pages lay out.
 */
function useViewerFrame(): ViewerFrame | null {
  const [frame, setFrame] = useState<ViewerFrame | null>(null);
  useLayoutEffect(() => {
    let raf = 0;
    const resizes = new ResizeObserver(() => measure());
    const measure = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const viewer = document.querySelector("[data-viewer-pages]");
        if (!viewer) {
          setFrame(null);
          return;
        }
        resizes.observe(viewer);
        let pagesRight: number | null = null;
        for (const page of viewer.querySelectorAll("[data-page-index]")) {
          resizes.observe(page);
          const rect = page.getBoundingClientRect();
          if (rect.width > 0)
            pagesRight = Math.max(pagesRight ?? rect.right, rect.right);
        }
        const rect = viewer.getBoundingClientRect();
        const columnLeft = viewer.hasAttribute(PAGES_PAST_INSET_ATTR)
          ? rect.right -
            REVIEW_COLUMN_REM *
              parseFloat(getComputedStyle(document.documentElement).fontSize)
          : Math.min(pagesRight ?? rect.right, rect.right);
        const next = { viewer: rect, columnLeft };
        setFrame((prev) => (sameFrame(prev, next) ? prev : next));
      });
    };
    measure();
    // Catches the viewer being replaced and pages mounting, which no observer
    // on the old elements sees.
    const mutations = new MutationObserver(measure);
    mutations.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("scroll", measure, true);
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(raf);
      resizes.disconnect();
      mutations.disconnect();
      window.removeEventListener("scroll", measure, true);
      window.removeEventListener("resize", measure);
    };
  }, []);
  return frame;
}

function sameFrame(a: ViewerFrame | null, b: ViewerFrame): boolean {
  if (!a) return false;
  return (
    a.columnLeft === b.columnLeft &&
    a.viewer.left === b.viewer.left &&
    a.viewer.top === b.viewer.top &&
    a.viewer.right === b.viewer.right &&
    a.viewer.height === b.viewer.height
  );
}

/**
 * The card's top before clamping: level with the selected item, or where it last
 * was while a step scrolls or the item is not mounted.
 */
function useCardTop(
  item: ReviewItem | null,
  frame: ViewerFrame | null,
): number | null {
  const itemTop = useItemTop(item);
  const held = useSyncExternalStore(subscribeCardHold, () => reviewCard.held);
  const lastRef = useRef<number | null>(null);
  const top =
    (held ? lastRef.current : null) ??
    itemTop ??
    lastRef.current ??
    frame?.viewer.top ??
    null;
  lastRef.current = top;
  return top;
}

/** Tells stepping that the card is open, so items are scrolled to the top beside it. */
function useCardOpen(): void {
  useEffect(() => {
    reviewCard.open = true;
    return () => {
      reviewCard.open = false;
      reviewCard.top = null;
    };
  }, []);
}

/** The selected item's top on screen, kept current as the pages scroll; null while it is not mounted. */
function useItemTop(item: ReviewItem | null): number | null {
  const [top, setTop] = useState<number | null>(null);
  const itemRef = useRef(item);
  itemRef.current = item;
  const itemId = item?.id ?? null;
  useLayoutEffect(() => {
    const item = itemRef.current;
    if (!item) {
      setTop(null);
      return;
    }
    let raf = 0;
    const measure = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const el = reviewItemElement(item);
        setTop(el ? el.getBoundingClientRect().top : null);
      });
    };
    measure();
    window.addEventListener("scroll", measure, true);
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", measure, true);
      window.removeEventListener("resize", measure);
    };
  }, [itemId]);
  return top;
}

/** The pages' scrollbar would run under the card, so it is hidden while the card is open. */
function useHiddenPageScrollbar(): void {
  useEffect(() => {
    document.documentElement.dataset.reviewCard = "";
    return () => {
      delete document.documentElement.dataset.reviewCard;
    };
  }, []);
}
