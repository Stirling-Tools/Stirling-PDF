import type { StoryObj } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import {
  fixtureResponse,
  toolPanelMeta,
  toolPanelServer,
} from "@editor/components/tools/toolPanelStory/toolPanelMeta";
import {
  runToResults,
  STAGE_TIMEOUT,
  waitForPanelText,
} from "@editor/components/tools/toolPanelStory/toolPanelStoryPlay";

/**
 * OCR as the desktop app shows it in local mode, on the bundled backend with no
 * account. Its languages load either way; running it needs an account or the
 * offline licence key an MSI provisions.
 */
const meta = {
  title: "Tools/Recognize Text/Desktop",
  ...toolPanelMeta("ocr", { files: ["scanned-no-ocr.pdf"] }),
};
export default meta;

type Story = StoryObj<typeof meta>;

const OCR_SERVER = toolPanelServer(
  http.get("*/api/v1/ui-data/ocr-pdf", () =>
    HttpResponse.json({ languages: ["eng"] }),
  ),
  fixtureResponse("/api/v1/misc/ocr-pdf", "sample.pdf"),
);

/** `get_desktop_license` once the shell has verified a provisioned key. */
const OFFLINE_LICENCE = {
  valid: true,
  expiry: null,
  plan: "desktop-3.x",
  error: null,
};

export const SignInToRun: Story = {
  parameters: OCR_SERVER,
  play: async (context) => {
    const panel = await waitForPanelText(context, "English");
    await panel.findByRole("button", { name: "Sign in to use" }, STAGE_TIMEOUT);
  },
};

export const OfflineLicenceResults: Story = {
  parameters: { ...OCR_SERVER, desktopLicense: OFFLINE_LICENCE },
  play: async (context) => {
    await waitForPanelText(context, "English");
    await runToResults(context);
  },
};
