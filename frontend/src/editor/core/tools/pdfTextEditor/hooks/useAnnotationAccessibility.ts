import { useCallback, useMemo } from "react";
import type { Command } from "@editor/tools/pdfTextEditor/commands/Command";
import { SetCommentContentsCommand } from "@editor/tools/pdfTextEditor/commands/SetCommentContentsCommand";
import { SetFormFieldTooltipCommand } from "@editor/tools/pdfTextEditor/commands/SetFormFieldTooltipCommand";
import { TagCommentCommand } from "@editor/tools/pdfTextEditor/commands/TagCommentCommand";
import { TagFormFieldCommand } from "@editor/tools/pdfTextEditor/commands/TagFormFieldCommand";
import type {
  EditorStore,
  EditorViewState,
} from "@editor/tools/pdfTextEditor/store/EditorStore";
import type { SelectionState } from "@editor/tools/pdfTextEditor/types";
import {
  annotationAccessibility,
  type AnnotationAccessibility,
} from "@editor/tools/pdfTextEditor/util/annotationAccessibility";

type Editable = Extract<AnnotationAccessibility, { kind: "editable" }>;

/**
 * The accessibility of the selected form field or comment, null unless one
 * is selected, with ways to tag it and change what a screen reader announces
 * it by. Describing an untagged one tags it too.
 */
export function useAnnotationAccessibility(
  store: EditorStore,
  state: EditorViewState,
  selection: SelectionState,
) {
  const selected = useMemo(() => {
    const id = selection.annotationId;
    if (id === null) return null;
    for (const page of state.pages) {
      const box = page.annotations?.find((a) => a.id === id);
      if (box) return { pageIndex: page.pageIndex, box };
    }
    return null;
  }, [state.pages, selection.annotationId]);

  // A comment's tagging depends on the PDF/UA claim, which changes no page.
  const accessibility = useMemo((): AnnotationAccessibility | null => {
    const doc = store.document;
    return doc && selected
      ? annotationAccessibility(doc, selected.pageIndex, selected.box)
      : null;
  }, [store, selected, state.conformanceClaim]);

  const tag = useCallback(() => {
    if (!selected || accessibility?.kind !== "editable") return;
    if (accessibility.tagged) return;
    store.dispatch(tagCommand(selected.pageIndex, accessibility));
  }, [store, selected, accessibility]);

  const setDescription = useCallback(
    (text: string) => {
      if (!selected || accessibility?.kind !== "editable") return;
      // An emptied field removes the description rather than saving an empty one.
      const description = text === "" ? null : text;
      if (description === accessibility.description) return;
      store.dispatch(
        describeCommand(selected.pageIndex, accessibility, description),
      );
    },
    [store, selected, accessibility],
  );

  return { accessibility, tag, setDescription };
}

function tagCommand(
  pageIndex: number,
  { holder, annotation }: Editable,
  description?: string,
): Command {
  return holder === "Form"
    ? new TagFormFieldCommand({ pageIndex, annotation, tooltip: description })
    : new TagCommentCommand({ pageIndex, annotation, contents: description });
}

function describeCommand(
  pageIndex: number,
  accessibility: Editable,
  description: string | null,
): Command {
  if (!accessibility.tagged && description !== null) {
    return tagCommand(pageIndex, accessibility, description);
  }
  const { annotation } = accessibility;
  return accessibility.holder === "Form"
    ? new SetFormFieldTooltipCommand({
        pageIndex,
        annotation,
        tooltip: description,
      })
    : new SetCommentContentsCommand({
        pageIndex,
        annotation,
        contents: description,
      });
}
