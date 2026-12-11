// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QuickNavRailHost } from "@editor/components/shared/quickNav/QuickNavRailHost";
import type { QuickNavEntry } from "@editor/components/shared/quickNav/QuickNavRailBase";
import {
  QuickNavHostProvider,
  useRegisterQuickNavView,
  type QuickNavEntryId,
  type QuickNavToolReasons,
} from "@editor/contexts/QuickNavHostContext";

vi.mock("@editor/routes/hasPortal", () => ({ HAS_PORTAL: false }));
vi.mock("@editor/hooks/useConnectedServer", () => ({
  useConnectedServer: () => true,
}));
vi.mock("@editor/hooks/useLocalProcessingOnly", () => ({
  useLocalProcessingOnly: () => false,
}));
vi.mock("@editor/hooks/useProcessingFolderCreation", () => ({
  canCreateProcessingFolders: false,
}));
vi.mock("@editor/ui/Icon", () => ({ Icon: () => null }));
vi.mock("@editor/components/shared/quickNav/QuickNavRailContainer", () => ({
  QuickNavRailContainer: ({ groups }: { groups: QuickNavEntry[][] }) => (
    <>
      {groups.flat().map((entry) => (
        <button key={entry.id} disabled={entry.disabled} title={entry.reason}>
          {entry.label}
        </button>
      ))}
    </>
  ),
}));

const NO_ACTIONS = {};

function View(props: {
  toolReasons?: QuickNavToolReasons;
  hiddenTools?: QuickNavEntryId[];
}) {
  useRegisterQuickNavView(props, NO_ACTIONS);
  return null;
}

function setup(props: Parameters<typeof View>[0]) {
  render(
    <MemoryRouter initialEntries={["/"]}>
      <QuickNavHostProvider>
        <View {...props} />
        <QuickNavRailHost />
      </QuickNavHostProvider>
    </MemoryRouter>,
  );
}

// The test i18n answers with keys.
const automate = () =>
  screen.queryByRole("button", { name: "quickAccess.automate" });
const sign = () => screen.queryByRole("button", { name: "signMenu.title" });

it("greys out an unavailable tool while unavailable tools are shown", () => {
  setup({ toolReasons: { automate: "Disabled by server administrator" } });

  expect(automate()).toBeDisabled();
});

it("leaves a hidden tool off the rail", () => {
  setup({ hiddenTools: ["automate"] });

  expect(automate()).toBeNull();
  expect(sign()).toBeInTheDocument();
});

it("keeps Sign while any of its entries is still offered", () => {
  setup({ hiddenTools: ["sign", "certSign"] });

  expect(sign()).toBeInTheDocument();
});

it("drops Sign once every entry it would offer is hidden", () => {
  setup({ hiddenTools: ["sign", "certSign", "sharedSign"] });

  expect(sign()).toBeNull();
});
