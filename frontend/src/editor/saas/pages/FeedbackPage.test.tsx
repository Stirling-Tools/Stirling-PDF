// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const { userback } = vi.hoisted(() => ({
  userback: vi.fn((): Promise<unknown> => new Promise(() => {})),
}));

vi.mock("@userback/widget", () => ({
  default: userback,
  getUserback: () => undefined,
}));
vi.mock("@editor/auth/ui/AuthShell", () => ({ AuthShell: () => null }));

describe("FeedbackPage", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    window.history.replaceState(null, "", "/");
  });

  it("attaches the details from the link that opened it", async () => {
    vi.stubEnv("VITE_USERBACK_TOKEN", "token");
    window.history.replaceState(
      null,
      "",
      "/feedback?appVersion=3.6.1&serverVersion=3.5.0&tool=compress&view=viewer",
    );
    const { default: FeedbackPage } =
      await import("@editor/pages/FeedbackPage");
    render(<FeedbackPage />);

    expect(userback).toHaveBeenCalledWith(
      "token",
      expect.objectContaining({
        custom_data: {
          appVersion: "3.6.1",
          serverVersion: "3.5.0",
          tool: "compress",
          view: "viewer",
        },
      }),
    );
  });
});
