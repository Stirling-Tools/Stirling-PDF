// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import type { ReactNode } from "react";
import { MemoryRouter, Navigate, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RunLocationGate } from "@editor/components/runLocation/RunLocationGate";
import { startDownload } from "@editor/components/runLocation/startDownload";
import { DOWNLOAD_URLS } from "@editor/constants/downloads";

vi.mock("@editor/components/PublicRouteProviders", () => ({
  PublicRouteProviders: ({ children }: { children: ReactNode }) => (
    <MantineProvider>{children}</MantineProvider>
  ),
}));
vi.mock("react-i18next", () => ({
  Trans: ({ defaults }: { defaults: string }) => defaults,
  useTranslation: () => ({
    t: (_key: string, fallback: string, options: Record<string, string> = {}) =>
      fallback.replace(/\{\{(\w+)\}\}/g, (_, name: string) => options[name]),
  }),
}));
vi.mock("@editor/components/runLocation/startDownload", () => ({
  startDownload: vi.fn(),
}));
// Detection reads the runner's own OS, so pin it: CI runs on Linux.
vi.mock(
  "@editor/components/runLocation/desktopTargets",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@editor/components/runLocation/desktopTargets")
    >()),
    detectDesktopTarget: vi.fn(() => Promise.resolve("mac")),
  }),
);

const SEEN_KEY = "stirling.runLocationChosen.v1";

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<RunLocationGate />}>
          <Route path="*" element={<div>The app</div>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

function choose(label: string) {
  fireEvent.click(screen.getByLabelText(new RegExp(label)));
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
}

describe("RunLocationGate", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.mocked(startDownload).mockClear();
  });

  it("shows the chooser instead of the app on a first visit", () => {
    renderAt("/");
    expect(
      screen.getByRole("heading", {
        name: "Where do you want to run Stirling?",
      }),
    ).toBeInTheDocument();
    expect(screen.queryByText("The app")).not.toBeInTheDocument();
  });

  it("goes straight to the app once a choice has been confirmed", () => {
    window.localStorage.setItem(SEEN_KEY, "true");
    renderAt("/");
    expect(screen.getByText("The app")).toBeInTheDocument();
  });

  it("lets the Team link through without recording a choice", () => {
    renderAt("/team");
    expect(screen.getByText("The app")).toBeInTheDocument();
    expect(window.localStorage.getItem(SEEN_KEY)).toBeNull();
  });

  it.each(["/login?next=%2Fteam%3Futm_campaign%3Dnov", "/signup?next=%2Fteam"])(
    "lets sign-in through on the way back to the Team link: %s",
    (path) => {
      renderAt(path);
      expect(screen.getByText("The app")).toBeInTheDocument();
    },
  );

  it.each(["/enterprise", "/procurement"])(
    "lets the Enterprise landing link %s through without recording a choice",
    (path) => {
      renderAt(path);
      expect(screen.getByText("The app")).toBeInTheDocument();
      expect(window.localStorage.getItem(SEEN_KEY)).toBeNull();
    },
  );

  it("lets sign-in through on the way back to the Enterprise page", () => {
    renderAt("/login?next=%2Fenterprise%3Fsource%3Dsales");
    expect(screen.getByText("The app")).toBeInTheDocument();
  });

  it.each(["/team", "/login?next=%2Fteam"])(
    "stays out of the way once %s hands the visitor on into the app",
    (path) => {
      render(
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route element={<RunLocationGate />}>
              {/* Each step of the Team link moves on, as TeamRedirect and sign-in do. */}
              <Route path="/login" element={<Navigate to="/team" replace />} />
              <Route
                path="/team"
                element={<Navigate to="/settings/billing" replace />}
              />
              <Route path="*" element={<div>The app</div>} />
            </Route>
          </Routes>
        </MemoryRouter>,
      );
      expect(screen.getByText("The app")).toBeInTheDocument();
    },
  );

  it.each([
    "/share/00dcac3a-fc7a-4989-9c4f-97745484d62f",
    "/login?next=%2Fshare%2F00dcac3a-fc7a-4989-9c4f-97745484d62f",
    "/login?from=%2Fshare%2F00dcac3a-fc7a-4989-9c4f-97745484d62f%3Faction%3Ddownload",
    "/signup?next=%2Fshare%2F00dcac3a-fc7a-4989-9c4f-97745484d62f",
  ])("lets %s through to the shared file without asking", (path) => {
    renderAt(path);
    expect(screen.getByText("The app")).toBeInTheDocument();
    expect(window.localStorage.getItem(SEEN_KEY)).toBeNull();
  });

  it("still asks on sign-in headed to a share-like path that is not a share link", () => {
    renderAt("/login?next=%2Fshared");
    expect(screen.queryByText("The app")).not.toBeInTheDocument();
  });

  it("still asks on sign-in headed anywhere else", () => {
    renderAt("/login");
    expect(screen.queryByText("The app")).not.toBeInTheDocument();
  });

  it("lets flow links through without recording a choice", () => {
    renderAt("/auth/callback");
    expect(screen.getByText("The app")).toBeInTheDocument();
    expect(window.localStorage.getItem(SEEN_KEY)).toBeNull();
  });

  it("opens the app and records the choice when browser is confirmed", () => {
    renderAt("/login");
    choose("In your browser");
    expect(screen.getByText("The app")).toBeInTheDocument();
    expect(window.localStorage.getItem(SEEN_KEY)).toBe("true");
  });

  it("records the choice before the desktop step and downloads on request", async () => {
    renderAt("/");
    choose("On your computer");
    expect(window.localStorage.getItem(SEEN_KEY)).toBe("true");
    // The step detects the visitor's OS asynchronously on mount; let that settle.
    await act(async () => {});
    expect(
      screen.getByRole("heading", { name: "Get the desktop app" }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Download for/ }));
    expect(startDownload).toHaveBeenCalledWith(DOWNLOAD_URLS.MAC);
    expect(
      screen.getByRole("heading", { name: "Your download has started" }),
    ).toBeInTheDocument();

    expect(screen.queryByText("The app")).not.toBeInTheDocument();
  });

  it("shows the server setup with a run command", () => {
    renderAt("/");
    choose("On your server");
    expect(window.localStorage.getItem(SEEN_KEY)).toBe("true");
    expect(
      screen.getByRole("heading", { name: "Set up your server" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/stirlingtools\/stirling-pdf:latest/),
    ).toBeInTheDocument();
  });

  it("returns to the choices from a step, keeping what was picked", () => {
    renderAt("/");
    choose("On your server");
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(
      screen.getByRole("heading", {
        name: "Where do you want to run Stirling?",
      }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/On your server/)).toBeChecked();
  });
});
