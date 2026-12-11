// @vitest-environment jsdom
import { act, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { useAuth } from "@editor/auth/UseSession";
import { AppConfigProvider } from "@editor/contexts/AppConfigContext";
import {
  QuickNavHostProvider,
  useQuickNavHost,
} from "@editor/contexts/QuickNavHostContext";
import { QuickNavHostBridge } from "@editor/components/shared/quickNav/QuickNavHostBridge";
import {
  fetchSigningSessions,
  type SigningSessions,
} from "@editor/api/signing";
import { alert } from "@editor/components/toast";
import { markSigningItemSeen } from "@editor/services/signingSeenStore";
import { expectConsole } from "@editor/tests/failOnConsole";

const auth = vi.hoisted<Pick<ReturnType<typeof useAuth>, "user" | "loading">>(
  () => ({ user: { id: "ada" }, loading: false }),
);
const access = vi.hoisted(() => ({ granted: true, settled: true }));

vi.mock("@editor/auth/UseSession", () => ({
  useAuth: () => ({
    ...auth,
    displayName: auth.user?.id ?? null,
    isAnonymous: false,
  }),
}));
vi.mock("@editor/hooks/usePortalAccess", () => ({
  usePortalAccessState: () => access,
}));
vi.mock("@editor/api/signing", () => ({ fetchSigningSessions: vi.fn() }));
vi.mock("@editor/components/toast", () => ({ alert: vi.fn() }));
vi.mock("@editor/components/shared/quickNav/useQuickNavToolReasons", () => ({
  useQuickNavToolReasons: () => ({ reasons: null, hidden: [] }),
}));
vi.mock("@editor/services/thumbnailGenerationService", () => ({
  thumbnailGenerationService: { generateThumbnails: vi.fn(async () => []) },
}));

const mockFetch = vi.mocked(fetchSigningSessions);
const EMPTY: SigningSessions = { signRequests: [], mySessions: [] };
const UNREAD: SigningSessions = {
  signRequests: [],
  mySessions: [
    {
      sessionId: "session-1",
      documentName: "Document.pdf",
      createdAt: "2026-09-14T12:00:00Z",
      participantCount: 2,
      signedCount: 1,
      finalized: false,
    },
  ],
};

function RailState() {
  const host = useQuickNavHost();
  return (
    <>
      <output data-testid="access">{String(host?.portalAccess)}</output>
      <output data-testid="badge">{host?.signingBadge}</output>
      <output data-testid="items">{JSON.stringify(host?.signingItems)}</output>
    </>
  );
}

function setup() {
  const clients = {
    editor: new QueryClient({ defaultOptions: { queries: { retry: false } } }),
    processor: new QueryClient({
      defaultOptions: { queries: { retry: false } },
    }),
  };
  const markup = (
    app: keyof typeof clients | null,
    configReady = true,
    signingEnabled = true,
  ) => (
    <MemoryRouter>
      <QuickNavHostProvider>
        <RailState />
        {app && (
          <QueryClientProvider key={app} client={clients[app]}>
            <AppConfigProvider
              autoFetch={false}
              bootstrapMode="non-blocking"
              initialConfig={
                configReady
                  ? { storageGroupSigningEnabled: signingEnabled }
                  : null
              }
            >
              <QuickNavHostBridge />
            </AppConfigProvider>
          </QueryClientProvider>
        )}
      </QuickNavHostProvider>
    </MemoryRouter>
  );
  const view = render(markup("editor"));
  return (
    app: keyof typeof clients | null,
    configReady = true,
    signingEnabled = true,
  ) => view.rerender(markup(app, configReady, signingEnabled));
}

function expectRail(granted: boolean, count: number) {
  expect(screen.getByTestId("access")).toHaveTextContent(String(granted));
  expect(screen.getByTestId("badge")).toHaveTextContent(String(count));
}

describe("quick-nav account data during view switches", () => {
  beforeEach(() => {
    auth.user = { id: "ada" };
    auth.loading = false;
    access.granted = true;
    access.settled = true;
    localStorage.clear();
    mockFetch.mockReset();
    vi.mocked(alert).mockClear();
    mockFetch.mockResolvedValue(UNREAD);
  });

  it("keeps the unread count in sync as owners view updates and ready sessions", async () => {
    const partial = UNREAD.mySessions[0];
    mockFetch.mockResolvedValue({
      signRequests: [
        {
          sessionId: "request",
          documentName: "Request.pdf",
          ownerUsername: "Owner",
          createdAt: "2026-09-24",
          dueDate: "",
          myStatus: "PENDING",
        },
      ],
      mySessions: [
        partial,
        { ...partial, sessionId: "ready", signedCount: 2 },
        { ...partial, sessionId: "closed", finalized: true },
      ],
    });
    setup();
    await waitFor(() => expectRail(true, 3));
    const unreadCount = () =>
      JSON.parse(screen.getByTestId("items").textContent ?? "[]").filter(
        (item: { unread: boolean }) => item.unread,
      ).length;
    expect(unreadCount()).toBe(3);
    act(() => markSigningItemSeen("ada", { ...partial, kind: "session" }));
    await waitFor(() => expectRail(true, 2));
    expect(unreadCount()).toBe(2);
    act(() =>
      markSigningItemSeen("ada", {
        ...partial,
        kind: "session",
        sessionId: "ready",
        signedCount: 2,
      }),
    );
    await waitFor(() => expectRail(true, 1));
    expect(unreadCount()).toBe(1);
    expect(
      JSON.parse(screen.getByTestId("items").textContent ?? "[]"),
    ).toHaveLength(4);
  });
  it("retains access and the count until each incoming lookup settles", async () => {
    const switchView = setup();
    await waitFor(() => expectRail(true, 1));
    switchView(null);
    expectRail(true, 1);

    let resolveSessions = (_value: SigningSessions) => {};
    mockFetch.mockReturnValue(
      new Promise((resolve) => {
        resolveSessions = resolve;
      }),
    );
    auth.user = null;
    auth.loading = true;
    access.granted = false;
    access.settled = false;
    switchView("processor", false);
    expectRail(true, 1);

    auth.user = { id: "ada" };
    auth.loading = false;
    switchView("processor", false);
    expectRail(true, 1);

    switchView("processor");
    expectRail(true, 1);
    access.settled = true;
    switchView("processor");
    expectRail(false, 1);

    await act(async () => resolveSessions(EMPTY));
    await waitFor(() => expectRail(false, 0));

    mockFetch.mockReturnValue(
      new Promise((resolve) => {
        resolveSessions = resolve;
      }),
    );
    access.settled = false;
    switchView("editor", false);
    expectRail(false, 0);
    switchView("editor");
    expectRail(false, 0);
    await act(async () => resolveSessions(UNREAD));
    await waitFor(() => expectRail(false, 1));
    switchView("editor", true, false);
    expectRail(false, 0);
  });

  it("keeps the previous count when the incoming signing request fails", async () => {
    const switchView = setup();
    await waitFor(() => expectRail(true, 1));
    expectConsole.error(/Failed to fetch signing data/);
    let rejectSessions = (_error: Error) => {};
    mockFetch.mockReturnValue(
      new Promise((_resolve, reject) => {
        rejectSessions = reject;
      }),
    );
    switchView("processor");
    await act(async () => rejectSessions(new Error("Network unavailable")));
    await waitFor(() => expect(alert).toHaveBeenCalled());
    expectRail(true, 1);
  });

  it("drops the previous account's values during an account change and sign-out", async () => {
    const switchView = setup();
    await waitFor(() => expectRail(true, 1));
    let resolveSessions = (_value: SigningSessions) => {};
    mockFetch.mockReturnValue(
      new Promise((resolve) => {
        resolveSessions = resolve;
      }),
    );

    auth.user = { id: "grace" };
    access.settled = false;
    switchView("editor");
    expectRail(false, 0);

    access.settled = true;
    switchView("editor");
    await act(async () => resolveSessions(UNREAD));
    await waitFor(() => expectRail(true, 1));

    mockFetch.mockResolvedValue(EMPTY);
    auth.user = null;
    access.granted = false;
    access.settled = true;
    switchView("editor");
    expectRail(false, 0);
  });
});
