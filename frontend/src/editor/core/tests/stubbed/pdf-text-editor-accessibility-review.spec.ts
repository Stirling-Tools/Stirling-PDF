import { test, expect } from "@editor/tests/helpers/stub-test-base";
import { openInTextEditor } from "@editor/tests/helpers/pdf-text-editor";
import type { Page } from "@playwright/test";
import { formulasPdf } from "@editor/tools/pdfTextEditor/__tests__/pdfFixtures";
import path from "path";

// Accessibility is fixed in the review, not the editor: the review card
// describes images, and the description survives a save.

const FIXTURE = path.join(
  import.meta.dirname,
  "../test-fixtures/tagged-sample.pdf",
);
const RESTRICTED = path.join(
  import.meta.dirname,
  "../test-fixtures/owner-only-restricted.pdf",
);

interface EditorWindow {
  __editor_store: {
    document: {
      structure: (pageIndex: number) => {
        alt: (mcid: number) => string | null;
        describableType: (mcid: number) => string | null;
        decorative: (mcid: number) => boolean;
        links: () => { annotation: number; holder: string | null }[];
        linkContents: (annotation: number) => string | null;
        setLinkContents: (annotation: number, contents: string | null) => void;
        comments: {
          all: () => { annotation: number; position: number }[];
          held: (annotation: number) => boolean;
        };
      };
    };
    state: {
      pages: {
        runs: { id: string; text: string }[];
        images: { id: string; mcid?: number; artifact?: boolean }[];
      }[];
    };
  };
  __prev_document?: unknown;
}

interface BlockTypeWindow {
  __editor_store: {
    state: { pages: { runs: { id: string; mcid?: number }[] }[] };
    document: {
      structure: (pageIndex: number) => {
        block: (mcid: number) => { type: string | null } | null;
      };
    };
  };
}

const FIRST_IMAGE = () =>
  (window as unknown as EditorWindow).__editor_store.state.pages[0].images[0];

async function openFixture(page: Page) {
  await openInTextEditor(page, FIXTURE);
  await expect(page.getByTestId("pdf-editor-page-0")).toBeVisible({
    timeout: 30_000,
  });
  await expect
    .poll(() => page.evaluate(FIRST_IMAGE).then((image) => image?.id ?? null), {
      timeout: 30_000,
    })
    .not.toBeNull();
}

async function saveAndReopen(page: Page) {
  const downloaded = page.waitForEvent("download", { timeout: 30_000 });
  await page.getByTestId("pdf-editor-download").click();
  const confirm = page.getByTestId("pdf-editor-save-risk-confirm");
  if (await confirm.isVisible().catch(() => false)) await confirm.click();
  const saved = test.info().outputPath("accessibility-review.pdf");
  await (await downloaded).saveAs(saved);
  await page.evaluate(() => {
    const w = window as unknown as EditorWindow;
    w.__prev_document = w.__editor_store.document;
  });
  await openInTextEditor(page, saved);
  await page.waitForFunction(
    () => {
      const w = window as unknown as EditorWindow;
      const s = w.__editor_store;
      return !!s?.document && s.document !== w.__prev_document;
    },
    undefined,
    { timeout: 30_000 },
  );
}

test.describe("PDF accessibility review", () => {
  test("describes an image, then the editor saves it", async ({ page }) => {
    test.setTimeout(120_000);
    await openFixture(page);

    // The editor itself offers no accessibility controls.
    await expect(
      page.getByTestId("pdf-editor-document-accessibility"),
    ).toHaveCount(0);

    await page.getByTestId("viewer-review-accessibility").click();
    const card = page.getByTestId("pdf-editor-quick-tag");
    await expect(card).toBeVisible({ timeout: 15_000 });

    const image = await page.evaluate(FIRST_IMAGE);
    await page.getByTestId(`pdf-editor-image-${image.id}`).click();
    const description = card.getByTestId("pdf-editor-quick-tag-description");
    await expect(description).toHaveValue("Bar chart of revenue by region");
    await expect(description).toHaveAttribute(
      "placeholder",
      "Describe the image",
    );
    const savedAlt = () =>
      page.evaluate(
        (mcid) =>
          (window as unknown as EditorWindow).__editor_store.document
            .structure(0)
            .alt(mcid),
        image.mcid!,
      );
    await description.fill("Revenue by region");
    // Saved as typed, with nothing to press, and the field keeps focus.
    await expect.poll(savedAlt).toBe("Revenue by region");
    await expect(description).toBeFocused();
    // Moving straight on still saves what was typed, to this image.
    await description.fill("Revenue by region, third quarter");
    await page.locator('[data-testid^="pdf-editor-run-"]').first().click();
    await expect.poll(savedAlt).toBe("Revenue by region, third quarter");

    // Leaving the review for the editor keeps the unsaved tags.
    await page.keyboard.press("Escape");
    await page.getByTestId("viewer-edit-text").click();
    await expect(card).toBeHidden();
    await saveAndReopen(page);

    const alt = await page.evaluate(
      (mcid) =>
        (window as unknown as EditorWindow).__editor_store.document
          .structure(0)
          .alt(mcid),
      image.mcid!,
    );
    expect(alt).toBe("Revenue by region, third quarter");
  });

  test("tags a highlight clicked on the text it covers", async ({ page }) => {
    test.setTimeout(120_000);
    await openFixture(page);
    await page.getByTestId("viewer-review-accessibility").click();
    const card = page.getByTestId("pdf-editor-quick-tag");
    await expect(card).toBeVisible({ timeout: 15_000 });

    // The fixture's highlight, fifth in page 2's /Annots, over "Revenue rose 18%".
    const position = 4;
    await page.getByTestId("pdf-editor-page-1").scrollIntoViewIfNeeded();
    const outline = page.getByTestId(`pdf-editor-annot-p1-annot-${position}`);
    await expect(outline).toBeVisible({ timeout: 30_000 });
    const box = (await outline.boundingBox())!;
    // The mouse, not the locator: a press lands on whatever is on top there.
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);

    await expect(
      card.getByTestId("pdf-editor-quick-tag-annotation-description"),
    ).toHaveValue("Confirm this figure with finance before release.");
    await card.getByTestId("pdf-editor-quick-tag-annotation").click();
    await expect
      .poll(() =>
        page.evaluate((position) => {
          const comments = (
            window as unknown as EditorWindow
          ).__editor_store.document.structure(1).comments;
          const highlight = comments
            .all()
            .find((comment) => comment.position === position)!;
          return comments.held(highlight.annotation);
        }, position),
      )
      .toBe(true);
  });

  test("tags an image of an equation as a Formula, keeping its description", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await openFixture(page);
    await page.getByTestId("viewer-review-accessibility").click();
    const card = page.getByTestId("pdf-editor-quick-tag");
    await expect(card).toBeVisible({ timeout: 15_000 });

    const image = await page.evaluate(FIRST_IMAGE);
    await page.getByTestId(`pdf-editor-image-${image.id}`).click();
    const figure = card.getByTestId("pdf-editor-quick-tag-image-type-Figure");
    const formula = card.getByTestId("pdf-editor-quick-tag-image-type-Formula");
    await expect(figure).toHaveAttribute("aria-pressed", "true");
    // The card follows the image while the page settles, so a press can land
    // beside the chip; pressing Formula again is a no-op.
    await expect(async () => {
      await formula.click();
      await expect(formula).toHaveAttribute("aria-pressed", "true", {
        timeout: 2_000,
      });
    }).toPass({ timeout: 20_000 });
    await expect(
      card.getByRole("textbox", { name: "Read aloud as" }),
    ).toHaveValue("Bar chart of revenue by region");
    await expect
      .poll(() =>
        page.evaluate(
          (mcid) =>
            (window as unknown as EditorWindow).__editor_store.document
              .structure(0)
              .describableType(mcid),
          image.mcid!,
        ),
      )
      .toBe("Formula");
  });

  test("shows a failed open's error while the editor runs hidden", async ({
    page,
  }) => {
    await page.getByTestId("file-input").setInputFiles(RESTRICTED);
    await page
      .getByRole("link", { name: "PDF Text Editor", exact: true })
      .first()
      .click({ timeout: 60_000 });
    await expect(page.getByTestId("pdf-editor-error")).toBeVisible({
      timeout: 30_000,
    });

    await page.getByTestId("viewer-review-accessibility").click();
    await expect(page.getByTestId("pdf-editor-review-host")).toBeAttached();
    // The outgoing editor's own alert can linger a moment; this is the review's.
    const alert = page.locator(".review-error").getByTestId("pdf-editor-error");
    await expect(alert).toBeVisible({ timeout: 30_000 });
    await expect(
      alert.getByRole("button", { name: "Enter permissions password" }),
    ).toBeVisible();
  });

  test("gives a tagged link with no description its text", async ({ page }) => {
    await openFixture(page);
    await page.getByTestId("viewer-review-accessibility").click();
    await expect(page.getByTestId("pdf-editor-quick-tag")).toBeVisible({
      timeout: 15_000,
    });
    // The fixture's held link is described; clear it as a file without one would be.
    const annotation = await page.evaluate(() => {
      const structure = (
        window as unknown as EditorWindow
      ).__editor_store.document.structure(1);
      const held = structure.links().find((link) => link.holder !== null)!;
      structure.setLinkContents(held.annotation, null);
      return held.annotation;
    });

    await page.getByTestId("pdf-editor-page-1").scrollIntoViewIfNeeded();
    const appendixRun = () =>
      page.evaluate(
        () =>
          (
            window as unknown as EditorWindow
          ).__editor_store.state.pages[1]?.runs.find((run) =>
            run.text.includes("appendix"),
          )?.id ?? null,
      );
    await expect.poll(appendixRun).not.toBeNull();
    const runId = await appendixRun();
    await page.getByTestId(`pdf-editor-run-${runId}`).click();
    const describe = page.getByTestId("pdf-editor-quick-tag-describe-links");
    await describe.click();
    await expect(describe).toBeHidden();
    const described = await page.evaluate(
      (link) =>
        (window as unknown as EditorWindow).__editor_store.document
          .structure(1)
          .linkContents(link),
      annotation,
    );
    expect(described).toMatch(/appendix/i);
  });

  test("tags text as a formula from the card, then asks how it reads aloud", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await openInTextEditor(page, {
      name: "formulas.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from(formulasPdf()),
    });
    await expect(page.getByTestId("pdf-editor-page-0")).toBeVisible({
      timeout: 30_000,
    });
    await page.getByTestId("viewer-review-accessibility").click();
    const card = page.getByRole("region", { name: "Accessibility review" });
    await expect(card).toBeVisible({ timeout: 15_000 });
    await expect(card).toBeFocused();

    const runId = await page.evaluate(
      () =>
        (
          window as unknown as EditorWindow
        ).__editor_store.state.pages[0].runs.find((run) =>
          run.text.includes("Where a is"),
        )!.id,
    );
    await page.getByTestId(`pdf-editor-run-${runId}`).click();
    const formula = card.getByRole("button", { name: /^Formula/ });
    await expect(formula).toHaveAttribute("aria-pressed", "false");
    // The card follows the selected text while the page settles, so a press can
    // land beside the chip; tagging it Formula again is a no-op.
    await expect(async () => {
      await formula.click();
      await expect(formula).toHaveAttribute("aria-pressed", "true", {
        timeout: 2_000,
      });
    }).toPass({ timeout: 20_000 });
    const description = card.getByRole("textbox", { name: "Read aloud as" });
    await description.fill("a is the rate");
    await card.getByRole("button", { name: "Save description" }).click();

    await expect
      .poll(() =>
        page.evaluate(() =>
          (window as unknown as EditorWindow).__editor_store.document
            .structure(0)
            .alt(3),
        ),
      )
      .toBe("a is the rate");
  });

  test("tags text as a heading level the chips leave out, from More", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await openFixture(page);
    await page.getByTestId("viewer-review-accessibility").click();
    const card = page.getByTestId("pdf-editor-quick-tag");
    await expect(card).toBeVisible({ timeout: 15_000 });

    const runId = await page.evaluate(
      () =>
        (
          window as unknown as EditorWindow
        ).__editor_store.state.pages[0].runs.find(
          (run) => run.text.trim().length >= 8,
        )!.id,
    );
    const more = card.getByTestId("pdf-editor-quick-tag-more");
    await expect(async () => {
      await page
        .getByTestId(`pdf-editor-run-${runId}`)
        .click({ timeout: 2_000 });
      await expect(more).toBeEnabled({ timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
    await more.click();
    await page.getByRole("menuitem", { name: "Heading 5" }).click();

    const blockType = () =>
      page.evaluate((id) => {
        const store = (window as unknown as BlockTypeWindow).__editor_store;
        const mcid = store.state.pages[0].runs.find(
          (run) => run.id === id,
        )?.mcid;
        if (mcid === undefined) return null;
        return store.document.structure(0).block(mcid)?.type ?? null;
      }, runId);
    await expect.poll(blockType).toBe("H5");
  });

  test("sets the language of a selected block from the card", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await openFixture(page);
    await page.getByTestId("viewer-review-accessibility").click();
    const card = page.getByTestId("pdf-editor-quick-tag");
    await expect(card).toBeVisible({ timeout: 15_000 });

    const [first, second] = await page.evaluate(() =>
      (window as unknown as EditorWindow).__editor_store.state.pages[0].runs
        .filter((run) => run.text.trim().length >= 8)
        .slice(0, 2)
        .map((run) => run.id),
    );
    const run = page.getByTestId(`pdf-editor-run-${first}`);
    const picker = card
      .getByTestId("pdf-editor-quick-tag-block-language")
      .getByRole("textbox");
    await expect(async () => {
      await run.click({ timeout: 2_000 });
      await expect(picker).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
    await expect(
      card.getByTestId("pdf-editor-quick-tag-selected-language"),
    ).toHaveCount(0);

    await expect(async () => {
      await run.click({ timeout: 2_000 });
      await picker.click({ timeout: 2_000 });
      await picker.fill("fr-FR");
      await page
        .getByRole("option", { name: /\(fr-FR\)$/ })
        .click({ timeout: 2_000 });
      await expect(picker).toHaveValue(/\(fr-FR\)$/, { timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    // Another block, then back: the language is the block's own, not the picker's.
    await expect(async () => {
      await page
        .getByTestId(`pdf-editor-run-${second}`)
        .click({ timeout: 2_000 });
      await expect(picker).not.toHaveValue(/\(fr-FR\)$/, { timeout: 2_000 });
      await run.click({ timeout: 2_000 });
      await expect(picker).toHaveValue(/\(fr-FR\)$/, { timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
  });

  test("sets the language of a few words inside a block from the card", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await openFixture(page);
    await page.getByTestId("viewer-review-accessibility").click();
    const card = page.getByTestId("pdf-editor-quick-tag");
    await expect(card).toBeVisible({ timeout: 15_000 });

    const runId = await page.evaluate(
      () =>
        (
          window as unknown as EditorWindow
        ).__editor_store.state.pages[0].runs.find(
          (run) => run.text.trim().length >= 8,
        )!.id,
    );
    const run = page.getByTestId(`pdf-editor-run-${runId}`);
    await run.click();
    const selectWords = () =>
      run.evaluate((el) => {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        let node = walker.nextNode();
        while (node && (node.textContent ?? "").trim().length < 4) {
          node = walker.nextNode();
        }
        if (!node) throw new Error("no text in the run");
        const start = (node.textContent ?? "").search(/\S/);
        window.getSelection()!.setBaseAndExtent(node, start, node, start + 4);
      });
    const picker = card
      .getByTestId("pdf-editor-quick-tag-selected-language")
      .getByRole("textbox");
    // The words are read-only in the review, but still selectable.
    await expect(async () => {
      await selectWords();
      await expect(picker).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
    await expect(picker).toHaveValue("");

    // The card follows the page while it settles, so a pick can land as it
    // redraws; picking the same language again is harmless.
    await expect(async () => {
      await selectWords();
      await picker.click({ timeout: 2_000 });
      await picker.fill("fr-FR");
      await page
        .getByRole("option", { name: /\(fr-FR\)$/ })
        .click({ timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    // Tagging the words as a Span clears the selection; selecting them again
    // finds that span, in the language just given.
    await expect(async () => {
      await selectWords();
      await expect(picker).toHaveValue(/\(fr-FR\)$/, { timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
  });

  test("the save prompt covers the card, so tags can't change under it", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await openInTextEditor(page, {
      name: "formulas.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from(formulasPdf()),
    });
    await expect(page.getByTestId("pdf-editor-page-0")).toBeVisible({
      timeout: 30_000,
    });
    await page.getByTestId("viewer-review-accessibility").click();
    const card = page.getByTestId("pdf-editor-quick-tag");
    await expect(card).toBeVisible({ timeout: 15_000 });
    const runId = await page.evaluate(
      () =>
        (
          window as unknown as EditorWindow
        ).__editor_store.state.pages[0].runs.find((run) =>
          run.text.includes("Where a is"),
        )!.id,
    );
    await page.getByTestId(`pdf-editor-run-${runId}`).click();
    await card.getByRole("button", { name: /^Quote/ }).click();

    await page.getByTestId("viewer-review-accessibility").click();
    await expect(
      page.getByRole("dialog", { name: "Save your tags?" }),
    ).toBeVisible();
    const chip = await card
      .getByRole("button", { name: /^Note/ })
      .boundingBox();
    const hitsCard = await page.evaluate(
      ({ x, y }) =>
        !!document
          .elementFromPoint(x, y)
          ?.closest('[data-testid="pdf-editor-quick-tag"]'),
      { x: chip!.x + chip!.width / 2, y: chip!.y + chip!.height / 2 },
    );
    expect(hitsCard).toBe(false);
  });

  test("marks an image decorative in the review, and the save keeps it", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await openFixture(page);
    await page.getByTestId("viewer-review-accessibility").click();
    const card = page.getByTestId("pdf-editor-quick-tag");
    await expect(card).toBeVisible({ timeout: 15_000 });

    const image = await page.evaluate(FIRST_IMAGE);
    await page.getByTestId(`pdf-editor-image-${image.id}`).click();
    const decorative = () =>
      page.evaluate(() => {
        const store = (window as unknown as EditorWindow).__editor_store;
        const first = store.state.pages[0]?.images[0];
        if (!first) return null;
        return (
          !!first.artifact ||
          (first.mcid !== undefined &&
            store.document.structure(0).decorative(first.mcid))
        );
      });
    expect(await decorative()).toBe(false);
    const decorativeChip = card.getByTestId("pdf-editor-quick-tag-decorative");
    await expect(decorativeChip).toHaveAttribute("aria-pressed", "false");
    await decorativeChip.click();
    await expect.poll(decorative).toBe(true);

    await page.keyboard.press("Escape");
    await page.getByTestId("viewer-edit-text").click();
    await expect(card).toBeHidden();
    await saveAndReopen(page);

    await expect.poll(decorative, { timeout: 30_000 }).toBe(true);
  });
});
