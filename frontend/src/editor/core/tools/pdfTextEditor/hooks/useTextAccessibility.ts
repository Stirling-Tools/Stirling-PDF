import { useCallback, useMemo } from "react";
import type { Command } from "@editor/tools/pdfTextEditor/commands/Command";
import { CompositeCommand } from "@editor/tools/pdfTextEditor/commands/CompositeCommand";
import { GroupBlocksCommand } from "@editor/tools/pdfTextEditor/commands/GroupBlocksCommand";
import { RetagInnerCommand } from "@editor/tools/pdfTextEditor/commands/RetagInnerCommand";
import { RetagBlockCommand } from "@editor/tools/pdfTextEditor/commands/RetagBlockCommand";
import { SetAltTextCommand } from "@editor/tools/pdfTextEditor/commands/SetAltTextCommand";
import { SetCaptionCommand } from "@editor/tools/pdfTextEditor/commands/SetCaptionCommand";
import { SetDecorativeCommand } from "@editor/tools/pdfTextEditor/commands/SetDecorativeCommand";
import { SetInnerLanguageCommand } from "@editor/tools/pdfTextEditor/commands/SetInnerLanguageCommand";
import { SetLinkContentsCommand } from "@editor/tools/pdfTextEditor/commands/SetLinkContentsCommand";
import {
  SetTextLanguageCommand,
  type LanguageTarget,
} from "@editor/tools/pdfTextEditor/commands/SetTextLanguageCommand";
import {
  TagLinkCommand,
  taggableLinks,
  undescribedLinks,
} from "@editor/tools/pdfTextEditor/commands/TagLinkCommand";
import { TagTextCommand } from "@editor/tools/pdfTextEditor/commands/TagTextCommand";
import { UngroupBlocksCommand } from "@editor/tools/pdfTextEditor/commands/UngroupBlocksCommand";
import {
  rangeTagTypes,
  TagTextRangeCommand,
} from "@editor/tools/pdfTextEditor/commands/TagTextRangeCommand";
import type { Furniture } from "@editor/tools/pdfTextEditor/model/artifactKind";
import type {
  CaptionHolder,
  DescribableType,
} from "@editor/tools/pdfTextEditor/model/PageStructure";
import type { StructureType } from "@editor/tools/pdfTextEditor/model/structureTypes";
import { describableTextBlock } from "@editor/tools/pdfTextEditor/util/accessibilityReview";
import type { TextLanguage } from "@editor/tools/pdfTextEditor/model/languageTag";
import type {
  EditorStore,
  EditorViewState,
} from "@editor/tools/pdfTextEditor/store/EditorStore";
import type {
  SelectionState,
  TextRange,
  TextRunSnapshot,
} from "@editor/tools/pdfTextEditor/types";
import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import { ensureAllPagesRead } from "@editor/tools/pdfTextEditor/hooks/useDocumentLoader";
import { captionHolderFor } from "@editor/tools/pdfTextEditor/util/captionPlacement";
import { matchingRuns } from "@editor/tools/pdfTextEditor/util/pageFurniture";
import {
  canBeArtifact,
  innerTags,
  retaggableText,
  sharedTextTag,
  textTag,
  type InnerTag,
  type TextTag,
  type TextTagChoice,
} from "@editor/tools/pdfTextEditor/util/textAccessibility";

/** The tags marking parts of the selected text, and the selection inside it. */
export interface InnerTagsControl {
  tags: readonly InnerTag[];
  /** The tag whose text is exactly what is selected inside the run. */
  active: number | null;
  onSelect: (index: number) => void;
  /** Retags tag `index`, or removes it with null. */
  onSet: (index: number, type: StructureType | null) => void;
  /** What the characters selected inside the run can be tagged as; null when nothing new is selected. */
  newTagTypes: readonly StructureType[] | null;
  onTagSelection: (type: StructureType) => void;
  /** Sets the language of tag `index`, or clears it with null. */
  onSetLanguage: (index: number, lang: string | null) => void;
  /** Tags the characters selected inside the run as a Span in `lang`; null when they cannot take one. */
  onLanguageSelection: ((lang: string) => void) | null;
  /** Sets the description of the links tag `index` holds; empty removes it. */
  onSetLinkDescription: (index: number, description: string) => void;
}

/** The selected run's links no element holds that can be tagged, and a way to tag them. */
export interface UntaggedLinksControl {
  count: number;
  onTag: () => void;
}

/** Tagged links over the selected run with no description, and a way to give each its text as one. */
export interface UndescribedLinksControl {
  count: number;
  onDescribe: () => void;
}

/** Matching text on other pages that the selected artifact's kind can be given, and a way to give it. */
export interface OtherPagesControl {
  /** How many other pages show such text. */
  pages: number;
  onApply: () => void;
}

/** The language the selected text's blocks are read in, and a way to change it. */
export interface TextLanguageControl {
  /** The language the blocks share; undefined when they differ. */
  language: TextLanguage | undefined;
  onSet: (lang: string | null) => void;
}

/**
 * The table of contents the selected blocks can be made, or the one the
 * session made that holds them, and a way to make or remove it.
 */
export type ContentsControl =
  | { kind: "make"; onMake: () => void }
  | { kind: "remove"; onRemove: () => void };

/** The description of the formula or figure the selected text makes up, and a way to change it. */
export interface TextDescriptionControl {
  type: DescribableType;
  description: string | null;
  /** An empty string removes the description. */
  onSet: (text: string) => void;
}

/**
 * The tag of the selected text, the one shared by every selected run (null
 * unless only runs are selected), and a way to set it on all of them. For one
 * run, also the tags marking parts of it and ways to change them: a selection
 * inside the text that is exactly one inner tag's text picks that tag; any
 * other is offered as new text to tag.
 */
export function useTextAccessibility(
  store: EditorStore,
  state: EditorViewState,
  selection: SelectionState,
) {
  // One memo over the pages: a retag changes no snapshot of the run, only
  // republishes them.
  const languageTargets = useMemo(
    () =>
      store.document
        ? textLanguageTargets(store.document, state, selection)
        : null,
    [store, state, selection],
  );
  const { run, targets, tag, caption, inner, newTagTypes } = useMemo(() => {
    const doc = store.document;
    const ids = new Set(selection.runIds);
    const selected =
      selection.imageIds.length === 0 && selection.shapeIds.length === 0
        ? state.pages.flatMap((page) => page.runs).filter((r) => ids.has(r.id))
        : [];
    if (!doc || selected.length === 0) {
      return {
        run: null,
        targets: [],
        tag: null,
        caption: null,
        inner: [],
        newTagTypes: null,
      };
    }
    const targets = selected.map((r) => ({ run: r, tag: textTag(doc, r) }));
    const shared = sharedTextTag(targets.map((target) => target.tag));
    const caption = captionHolderFor(doc, selected);
    const only = selected.length === 1 ? selected[0] : null;
    if (!only) {
      return {
        run: null,
        targets,
        tag: shared,
        caption,
        inner: [],
        newTagTypes: null,
      };
    }
    const tags = innerTags(doc, only);
    const range = selection.textRange;
    const picksTag = tags.some((t) => sameRange(t, range));
    const offersNew = range && !picksTag && shared.kind !== "artifact";
    return {
      run: only,
      targets,
      tag: shared,
      caption,
      inner: tags,
      newTagTypes: offersNew ? tagTypesFor(doc, only, range) : null,
    };
  }, [store, state.pages, selection]);

  const otherPages = useMemo((): OtherPagesControl | null => {
    const doc = store.document;
    if (!doc || !run || tag?.kind !== "artifact") return null;
    const pending = pendingMatches(doc, state.pages, run, tag.furniture);
    if (pending.length === 0) return null;
    return {
      pages: new Set(pending.map((target) => target.run.pageIndex)).size,
      onApply: () => {
        // A page not yet scrolled to would otherwise keep its furniture untagged.
        ensureAllPagesRead(store);
        const command = setTextTagCommand(
          doc,
          pendingMatches(doc, store.getState().pages, run, tag.furniture),
          { artifact: tag.furniture },
        );
        if (command) store.dispatch(command);
      },
    };
  }, [store, state.pages, run, tag]);

  const description = useMemo((): TextDescriptionControl | null => {
    const doc = store.document;
    const element = doc ? describedElement(doc, targets) : null;
    if (!doc || !element) return null;
    const { pageIndex, mcid } = element;
    const structure = doc.structure(pageIndex);
    return {
      type: element.type,
      description: structure.alt(mcid),
      onSet: (text) =>
        store.dispatch(
          new SetAltTextCommand({
            pageIndex,
            mcid,
            alt: text === "" ? null : text,
          }),
        ),
    };
    // state.pages: a description change republishes the pages, not the targets.
  }, [store, targets, state.pages]);

  const contents = useMemo((): ContentsControl | null => {
    const doc = store.document;
    if (!doc) return null;
    const group = sharedGroup(doc, targets);
    if (group !== null) {
      return {
        kind: "remove",
        onRemove: () =>
          store.dispatch(new UngroupBlocksCommand({ key: group })),
      };
    }
    if (!contentsCommand(doc, targets)) return null;
    return {
      kind: "make",
      onMake: () => {
        const command = contentsCommand(doc, targets);
        if (command) store.dispatch(command);
      },
    };
    // state.pages: grouping republishes the pages, not the targets.
  }, [store, targets, state.pages]);

  const untaggedLinks = useMemo((): UntaggedLinksControl | null => {
    const doc = store.document;
    const links = doc && run ? taggableLinks(doc, run.pageIndex, run.id) : [];
    if (!doc || !run || links.length === 0) return null;
    return {
      count: links.length,
      onTag: () => {
        const commands = links.map(
          ({ annotation }) =>
            new TagLinkCommand({ pageIndex: run.pageIndex, annotation }),
        );
        store.dispatch(
          commands.length === 1 ? commands[0] : new CompositeCommand(commands),
        );
        // Selecting the one link's text opens its description.
        if (links.length === 1) {
          const { start, end } = links[0].text;
          store.selection.setTextRange(run.id, { start, end });
        }
      },
    };
    // state.pages: tagging republishes the pages, not the run.
  }, [store, run, state.pages]);

  const undescribed = useMemo((): UndescribedLinksControl | null => {
    const doc = store.document;
    const links =
      doc && run ? undescribedLinks(doc, run.pageIndex, run.id) : [];
    if (!doc || !run || links.length === 0) return null;
    return {
      count: links.length,
      onDescribe: () => {
        const commands = links.map(
          ({ annotation, contents }) =>
            new SetLinkContentsCommand({
              pageIndex: run.pageIndex,
              annotations: [annotation],
              contents,
            }),
        );
        store.dispatch(
          commands.length === 1 ? commands[0] : new CompositeCommand(commands),
        );
      },
    };
    // state.pages: describing republishes the pages, not the run.
  }, [store, run, state.pages]);

  const activeInner = useMemo(
    () => inner.findIndex((t) => sameRange(t, selection.textRange)),
    [inner, selection.textRange],
  );

  /**
   * Retags each selected run's block, gives its untagged text an element of
   * its own, or makes it an artifact, as one undo step. Caption makes the
   * selected text a caption of the Figure or Table beside it.
   */
  const setTag = useCallback(
    (choice: TextTagChoice) => {
      const doc = store.document;
      if (!doc) return;
      const command =
        choice === "Caption"
          ? captionCommand(doc, targets, caption)
          : setTextTagCommand(doc, targets, choice);
      if (command) store.dispatch(command);
    },
    [store, targets, caption],
  );

  /** Selects inner tag `index`'s text. */
  const selectInner = useCallback(
    (index: number) => {
      const picked = inner[index];
      if (!run || !picked) return;
      store.selection.setTextRange(run.id, {
        start: picked.start,
        end: picked.end,
      });
    },
    [store, run, inner],
  );

  /** Retags inner tag `index`, or removes it with null. */
  const setInnerTag = useCallback(
    (index: number, type: StructureType | null) => {
      const picked = inner[index];
      if (!run || !picked) return;
      const retag = new RetagInnerCommand({
        pageIndex: run.pageIndex,
        key: picked.key,
        type,
      });
      store.dispatch(retag);
      if (retag.movedToRunId) store.selection.selectOne(retag.movedToRunId);
      else if (type === null) store.selection.setTextRange(run.id, null);
    },
    [store, run, inner],
  );

  /** Tags the characters selected inside the run as an element of their own. */
  const tagSelectedText = useCallback(
    (type: StructureType) => {
      const range = selection.textRange;
      if (!run || !range) return;
      const cut = new TagTextRangeCommand({
        pageIndex: run.pageIndex,
        runId: run.id,
        ...range,
        as: type,
      });
      store.dispatch(cut);
      if (cut.movedToRunId) {
        store.selection.selectOne(cut.movedToRunId);
      } else {
        // The cut redraws the text, so the range no longer names what it did.
        store.selection.setTextRange(run.id, null);
      }
    },
    [store, run, selection.textRange],
  );

  const setInnerLanguage = useCallback(
    (index: number, lang: string | null) => {
      const picked = inner[index];
      if (!run || !picked) return;
      store.dispatch(
        new SetInnerLanguageCommand({
          pageIndex: run.pageIndex,
          key: picked.key,
          lang,
        }),
      );
    },
    [store, run, inner],
  );

  const setLinkDescription = useCallback(
    (index: number, description: string) => {
      const link = inner[index]?.link;
      if (!run || !link) return;
      store.dispatch(
        new SetLinkContentsCommand({
          pageIndex: run.pageIndex,
          annotations: link.annotations,
          contents: description === "" ? null : description,
        }),
      );
    },
    [store, run, inner],
  );

  const spansSelection = newTagTypes?.includes("Span") ?? false;
  const setSelectionLanguage = useCallback(
    (lang: string) => {
      const range = selection.textRange;
      if (!run || !range) return;
      store.dispatch(
        new TagTextRangeCommand({
          pageIndex: run.pageIndex,
          runId: run.id,
          ...range,
          as: "Span",
          lang,
        }),
      );
      store.selection.setTextRange(run.id, null);
    },
    [store, run, selection.textRange],
  );

  const innerControl = useMemo(
    (): InnerTagsControl => ({
      tags: inner,
      active: activeInner < 0 ? null : activeInner,
      onSelect: selectInner,
      onSet: setInnerTag,
      newTagTypes,
      onTagSelection: tagSelectedText,
      onSetLanguage: setInnerLanguage,
      onLanguageSelection: spansSelection ? setSelectionLanguage : null,
      onSetLinkDescription: setLinkDescription,
    }),
    [
      inner,
      activeInner,
      selectInner,
      setInnerTag,
      newTagTypes,
      tagSelectedText,
      setInnerLanguage,
      spansSelection,
      setSelectionLanguage,
      setLinkDescription,
    ],
  );

  const language = useMemo((): TextLanguageControl | null => {
    const doc = store.document;
    if (!doc || !languageTargets) return null;
    const [first, ...rest] = languageTargets.map(({ pageIndex, mcid }) =>
      doc.textLanguage(pageIndex, mcid),
    );
    const shared = rest.every(
      (l) => l?.own === first?.own && l?.inherited === first?.inherited,
    );
    return {
      language: shared && first ? first : undefined,
      onSet: (lang) =>
        store.dispatch(
          new SetTextLanguageCommand({ targets: languageTargets, lang }),
        ),
    };
    // state.pages: a language change republishes the pages, not the targets.
  }, [store, languageTargets, state.pages]);

  return {
    tag,
    setTag,
    canCaption: caption !== null,
    contents,
    inner: innerControl,
    language,
    otherPages,
    description,
    untaggedLinks,
    undescribedLinks: undescribed,
  };
}

/**
 * The figure or formula every selected run's text belongs to, addressed by
 * one of its MCIDs; null when the runs do not all make up one that can take
 * a description.
 */
function describedElement(
  doc: EditorDocument,
  targets: readonly { run: TextRunSnapshot; tag: TextTag }[],
): { pageIndex: number; mcid: number; type: DescribableType } | null {
  const [first, ...rest] = targets.map(({ run }) => run);
  const described = first ? describableTextBlock(doc, first) : null;
  if (!first || !described) return null;
  // A file block may continue on the next page; one description covers it.
  const block = doc.documentBlockId(first.pageIndex, described.key);
  const sameBlock = rest.every((run) => {
    if (run.mcid === undefined || run.inForm) return false;
    const key = doc.structure(run.pageIndex).block(run.mcid)?.key;
    return !!key && doc.documentBlockId(run.pageIndex, key) === block;
  });
  return sameBlock
    ? { pageIndex: first.pageIndex, mcid: first.mcid!, type: described.type }
    : null;
}

/**
 * The text the selection's runs are tagged as, for setting their blocks'
 * language; null unless only runs are selected and every one can take one.
 */
function textLanguageTargets(
  doc: EditorDocument,
  state: EditorViewState,
  selection: SelectionState,
): LanguageTarget[] | null {
  if (
    selection.runIds.length === 0 ||
    selection.imageIds.length > 0 ||
    selection.shapeIds.length > 0
  ) {
    return null;
  }
  const ids = new Set(selection.runIds);
  const runs = state.pages
    .flatMap((page) => page.runs)
    .filter((r) => ids.has(r.id));
  const targets = runs.flatMap((r) => {
    const structure = doc.structure(r.pageIndex);
    return r.mcid !== undefined &&
      !r.inForm &&
      structure.cannotSetLanguage(r.mcid) === null &&
      !structure.decorative(r.mcid)
      ? [{ pageIndex: r.pageIndex, mcid: r.mcid }]
      : [];
  });
  return targets.length > 0 && targets.length === ids.size ? targets : null;
}

/**
 * One undo step setting `choice` on every run whose tag can be set; null when
 * none can.
 */
export function setTextTagCommand(
  doc: EditorDocument,
  targets: readonly { run: TextRunSnapshot; tag: TextTag }[],
  choice: TextTagChoice,
): Command | null {
  const commands = targets.flatMap(({ run, tag }) => {
    const command =
      typeof choice === "string"
        ? typeCommand(doc, run, tag, choice)
        : artifactCommand(doc, run, tag, choice.artifact);
    return command ? [command] : [];
  });
  if (commands.length <= 1) return commands[0] ?? null;
  return new CompositeCommand(commands);
}

/** The key of the group the session made that holds every selected run's block; null when there is none. */
function sharedGroup(
  doc: EditorDocument,
  targets: readonly { run: TextRunSnapshot }[],
): string | null {
  const keys = new Set(
    targets.map(({ run }) =>
      run.mcid === undefined
        ? null
        : (doc.groupOf(run.pageIndex, run.mcid)?.key ?? null),
    ),
  );
  const [key] = keys;
  return keys.size === 1 && key !== undefined ? key : null;
}

/**
 * One undo step making the selected text a table of contents, each block an
 * entry: untagged text is tagged as a paragraph and other text retagged as
 * one first. Null unless the text is in two or more blocks that can all be
 * entries.
 */
function contentsCommand(
  doc: EditorDocument,
  targets: readonly { run: TextRunSnapshot }[],
): Command | null {
  const steps: Command[] = [];
  const blocks = new Set<string>();
  for (const { run } of targets) {
    const { pageIndex, mcid } = run;
    const structure = doc.structure(pageIndex);
    if (mcid === undefined || !structure.owns(mcid)) {
      if (run.inForm || !retaggableText(doc, run)) return null;
      // TagTextCommand tags every run in the run's marked-content sequence.
      const sequence =
        mcid === undefined ? `run:${run.id}` : `${pageIndex}:mcid:${mcid}`;
      if (blocks.has(sequence)) continue;
      blocks.add(sequence);
      steps.push(new TagTextCommand({ pageIndex, runId: run.id, as: "P" }));
      continue;
    }
    const block = structure.block(mcid);
    // An added block's key is only unique on its page.
    const key = block && `${pageIndex}:${block.key}`;
    if (!key || run.inForm) return null;
    if (blocks.has(key)) continue;
    blocks.add(key);
    const blocker = doc.cannotGroup(pageIndex, mcid);
    const retags =
      blocker === "not-paragraph" &&
      doc.cannotRetagAs(pageIndex, mcid, "P") === null;
    if (retags)
      steps.push(new RetagBlockCommand({ pageIndex, mcid, type: "P" }));
    else if (blocker) return null;
  }
  if (blocks.size < 2) return null;
  const runs = targets.map(({ run }) => ({
    pageIndex: run.pageIndex,
    runId: run.id,
  }));
  return new CompositeCommand([
    ...steps,
    new GroupBlocksCommand({ type: "TOC", runs }),
  ]);
}

/**
 * One undo step making the selected text the caption of `holder`, giving
 * untagged text an element first; null without a holder.
 */
function captionCommand(
  doc: EditorDocument,
  targets: readonly { run: TextRunSnapshot }[],
  holder: CaptionHolder | null,
): Command | null {
  const run = targets[0]?.run;
  if (!run || !holder) return null;
  const { pageIndex } = run;
  const caption = new SetCaptionCommand({ pageIndex, runId: run.id, holder });
  if (run.mcid !== undefined && doc.structure(pageIndex).owns(run.mcid)) {
    return caption;
  }
  return new CompositeCommand([
    new TagTextCommand({ pageIndex, runId: run.id, as: "P" }),
    caption,
  ]);
}

/**
 * Text in the file's own element, or made an artifact through it, becomes an
 * artifact of `furniture` through that element; any other is retagged.
 */
function artifactCommand(
  doc: EditorDocument,
  run: TextRunSnapshot,
  tag: TextTag,
  furniture: Furniture | null,
): Command | null {
  const { pageIndex, mcid } = run;
  if (!canBeArtifact(tag)) return null;
  if (tag.kind === "artifact" && tag.furniture === furniture) return null;
  const retag = new TagTextCommand({
    pageIndex,
    runId: run.id,
    as: { artifact: furniture },
  });
  const throughElement =
    mcid !== undefined &&
    !run.artifact &&
    (tag.kind === "artifact" ||
      (tag.kind === "tagged" && !doc.structure(pageIndex).isAdded(mcid)));
  if (!throughElement) return retag;
  return new SetDecorativeCommand({
    pageIndex,
    mcid,
    decorative: true,
    furniture,
  });
}

function typeCommand(
  doc: EditorDocument,
  run: TextRunSnapshot,
  tag: TextTag,
  type: StructureType,
): Command | null {
  const { pageIndex } = run;
  // An MCID no element owns marks untagged text, which is retagged like any other.
  const mcid =
    run.mcid !== undefined && doc.structure(pageIndex).owns(run.mcid)
      ? run.mcid
      : undefined;
  if (tag.kind === "tagged") {
    if (tag.cannotRetag !== null || mcid === undefined) return null;
    return new RetagBlockCommand({ pageIndex, mcid, type });
  }
  if (tag.kind === "untagged" || tag.kind === "artifact") {
    if (!tag.taggable) return null;
    // An artifact by mark has no MCID; one by the session's decorative mark
    // keeps its element, which unmarking returns to the tree.
    if (mcid === undefined) {
      return new TagTextCommand({ pageIndex, runId: run.id, as: type });
    }
    return new CompositeCommand([
      new SetDecorativeCommand({ pageIndex, mcid, decorative: false }),
      new RetagBlockCommand({ pageIndex, mcid, type }),
    ]);
  }
  return null;
}

/**
 * The text on pages other than `run`'s that matches it as page furniture
 * does, and that marking as `furniture` would change.
 */
function pendingMatches(
  doc: EditorDocument,
  pages: EditorViewState["pages"],
  run: TextRunSnapshot,
  furniture: Furniture | null,
): { run: TextRunSnapshot; tag: TextTag }[] {
  return matchingRuns(pages, run.pageIndex, run).flatMap(({ run: match }) => {
    const tag = textTag(doc, match);
    return artifactCommand(doc, match, tag, furniture)
      ? [{ run: match, tag }]
      : [];
  });
}

function sameRange(a: TextRange, b: TextRange | null): boolean {
  return b !== null && a.start === b.start && a.end === b.end;
}

/**
 * The tags the selected characters can take; null when they are all of the
 * run's text, which the run's own tag already offers.
 */
function tagTypesFor(
  doc: EditorDocument,
  run: TextRunSnapshot,
  { start, end }: TextRange,
): StructureType[] | null {
  if (end > run.text.length) return null;
  if (run.text.slice(start, end).trim() === run.text.trim()) return null;
  return rangeTagTypes(doc, run.pageIndex, run.id, start, end);
}
