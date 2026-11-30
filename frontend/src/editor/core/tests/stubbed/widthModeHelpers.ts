import { expect } from "@editor/tests/helpers/stub-test-base";
import type { Page } from "@playwright/test";
import { waitForDocumentSettings } from "@editor/tests/helpers/pdf-text-editor";

/** Switch the PDF text editor to Wrap width mode. */
export async function selectWrapWidthMode(page: Page): Promise<void> {
  await waitForDocumentSettings(page);
  const wrap = page
    .getByTestId("pdf-editor-width-mode-control")
    .getByText("Wrap", { exact: true });
  // A click landing while the panel is still settling can be dropped.
  await expect(async () => {
    await wrap.click({ timeout: 2_000 });
    expect(await readWidthMode(page)).toBe("wrap");
  }).toPass({ timeout: 15_000 });
}

function readWidthMode(page: Page): Promise<string> {
  return page.evaluate(
    () =>
      (
        window as unknown as {
          __editor_store: { state: { widthMode: string } };
        }
      ).__editor_store.state.widthMode,
  );
}
