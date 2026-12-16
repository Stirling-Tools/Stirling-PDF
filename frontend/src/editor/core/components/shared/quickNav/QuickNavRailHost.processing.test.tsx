// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { QuickNavRailHost } from "@editor/components/shared/quickNav/QuickNavRailHost";
import type { QuickNavEntry } from "@editor/components/shared/quickNav/QuickNavRailBase";
import {
  QuickNavHostProvider,
  useRegisterQuickNavView,
  type QuickNavHostActions,
} from "@editor/contexts/QuickNavHostContext";
import { consumeProcessingFolderCreationRequest } from "@editor/utils/pendingProcessingFolderCreation";
import { EDITOR_BASENAME } from "@editor/routes/editorBasename";

const capability = vi.hoisted(() => ({ available: true }));
const connected = vi.hoisted(() => ({ value: true }));
const privacy = vi.hoisted(() => ({ localOnly: false }));
vi.mock("@editor/hooks/useLocalProcessingOnly", () => ({
  useLocalProcessingOnly: () => privacy.localOnly,
}));
vi.mock("@editor/hooks/useProcessingFolderCreation", () => ({
  get canCreateProcessingFolders() {
    return capability.available;
  },
}));
vi.mock("@editor/hooks/useConnectedServer", () => ({
  useConnectedServer: () => connected.value,
}));
vi.mock("@editor/ui/Icon", () => ({ Icon: () => null }));
vi.mock("@editor/components/shared/quickNav/QuickNavRailContainer", () => ({
  QuickNavRailContainer: ({
    groups,
    onOpenAccount,
    onOpenAccountShortcut,
    resolveAccountMenu,
  }: {
    groups: QuickNavEntry[][];
    onOpenAccount: () => void;
    onOpenAccountShortcut: (to: string) => void;
    resolveAccountMenu: () => QuickNavHostActions["accountMenu"];
  }) => (
    <>
      {groups.flat().map((entry) => (
        <button
          key={entry.id}
          disabled={entry.disabled}
          onClick={entry.disabled ? undefined : entry.onClick}
        >
          {entry.label}
        </button>
      ))}
      <button onClick={onOpenAccount}>Open settings</button>
      <button onClick={() => onOpenAccountShortcut("/settings/about")}>
        Open account shortcut
      </button>
      <button onClick={() => resolveAccountMenu()?.signOut?.()}>
        Sign out
      </button>
    </>
  ),
}));

function Host({ actions }: { actions: QuickNavHostActions }) {
  useRegisterQuickNavView({}, actions);
  const { pathname } = useLocation();
  return <output aria-label="Current path">{pathname}</output>;
}

function setup(path: string, actions: QuickNavHostActions = {}) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <QuickNavHostProvider>
        <Host actions={actions} />
        <QuickNavRailHost />
      </QuickNavHostProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  privacy.localOnly = false;
  capability.available = true;
  connected.value = true;
  consumeProcessingFolderCreationRequest();
});

it("hides off-device processing shortcuts under managed privacy", () => {
  privacy.localOnly = true;
  setup("/files");
  expect(
    screen.queryByRole("button", { name: "processingFolders.setup.title" }),
  ).toBeNull();
  expect(
    screen.queryByRole("button", { name: "quickAccess.automate" }),
  ).toBeNull();
  expect(
    screen.getByRole("button", { name: "fileSidebar.myFiles" }),
  ).toBeInTheDocument();
});

it.each(["/settings/general", "/docs", "/processor"])(
  "keeps folder processing available on %s and carries the request to the editor",
  (path) => {
    setup(path);
    fireEvent.click(
      screen.getByRole("button", { name: "processingFolders.setup.title" }),
    );
    expect(screen.getByLabelText("Current path")).toHaveTextContent(
      EDITOR_BASENAME,
    );
    expect(consumeProcessingFolderCreationRequest()).toBe(true);
    expect(consumeProcessingFolderCreationRequest()).toBe(false);
  },
);

it("opens directly when the current screen supplies the folder providers", () => {
  const createProcessingFolder = vi.fn();
  setup("/compress-pdf", { createProcessingFolder });
  fireEvent.click(
    screen.getByRole("button", { name: "processingFolders.setup.title" }),
  );
  expect(createProcessingFolder).toHaveBeenCalledOnce();
  expect(screen.getByLabelText("Current path")).toHaveTextContent(
    "/compress-pdf",
  );
  expect(consumeProcessingFolderCreationRequest()).toBe(false);
});

it("does not leave a pending request when navigation is declined", () => {
  const requestNavigation = vi.fn();
  setup("/settings/general", { requestNavigation });
  fireEvent.click(
    screen.getByRole("button", { name: "processingFolders.setup.title" }),
  );
  expect(requestNavigation).toHaveBeenCalledOnce();
  expect(screen.getByLabelText("Current path")).toHaveTextContent(
    "/settings/general",
  );
  expect(consumeProcessingFolderCreationRequest()).toBe(false);
});

it.each(["/settings/adminGeneral", "/compress-pdf"])(
  "guards account menu navigation from %s against unsaved changes",
  (path) => {
    let allowNavigation = false;
    const requestNavigation = vi.fn((go: () => void) => {
      if (allowNavigation) go();
    });
    setup(path, { requestNavigation });
    fireEvent.click(
      screen.getByRole("button", { name: "Open account shortcut" }),
    );
    expect(requestNavigation).toHaveBeenCalledOnce();
    expect(screen.getByLabelText("Current path")).toHaveTextContent(path);
    fireEvent.click(screen.getByRole("button", { name: "Open settings" }));
    expect(requestNavigation).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText("Current path")).toHaveTextContent(path);

    allowNavigation = true;
    fireEvent.click(
      screen.getByRole("button", { name: "Open account shortcut" }),
    );
    expect(screen.getByLabelText("Current path")).toHaveTextContent(
      "/settings/about",
    );
    fireEvent.click(screen.getByRole("button", { name: "Open settings" }));
    expect(screen.getByLabelText("Current path")).toHaveTextContent(
      /^\/settings$/,
    );
  },
);

it("guards account menu sign-out against unsaved changes", () => {
  let allowNavigation = false;
  const requestNavigation = vi.fn((go: () => void) => {
    if (allowNavigation) go();
  });
  const signOut = vi.fn();
  setup("/settings/adminGeneral", {
    requestNavigation,
    accountMenu: { shortcuts: [], signOut },
  });
  fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
  expect(requestNavigation).toHaveBeenCalledOnce();
  expect(signOut).not.toHaveBeenCalled();

  allowNavigation = true;
  fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
  expect(signOut).toHaveBeenCalledOnce();
});

it("omits folder processing in builds without the feature", () => {
  capability.available = false;
  setup("/settings/general");
  expect(
    screen.queryByRole("button", { name: "processingFolders.setup.title" }),
  ).toBeNull();
});

it("disables folder processing but keeps automate with no connected server", () => {
  connected.value = false;
  const createProcessingFolder = vi.fn();
  setup("/compress-pdf", { createProcessingFolder });

  const processing = screen.getByRole("button", {
    name: "processingFolders.setup.title",
  });
  const automate = screen.getByRole("button", {
    name: "quickAccess.automate",
  });
  expect(processing).toBeDisabled();
  expect(automate).toBeEnabled();

  fireEvent.click(processing);
  expect(createProcessingFolder).not.toHaveBeenCalled();
  expect(consumeProcessingFolderCreationRequest()).toBe(false);
});
