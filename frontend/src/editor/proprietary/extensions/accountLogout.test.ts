import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAccountLogout } from "@editor/extensions/accountLogout";
import { setPendingIdpLogout } from "@editor/auth/spring/idpLogout";

vi.mock("@editor/hooks/useNotifications", () => ({
  clearNotificationReadState: vi.fn(),
}));
vi.mock("@editor/services/workbenchSession", () => ({
  suspendWorkbenchSession: vi.fn(),
}));

describe("useAccountLogout (web)", () => {
  const assign = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("location", { ...window.location, assign });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    assign.mockReset();
  });

  it("navigates to the IdP logout page for SSO users instead of /login", async () => {
    const redirectToLogin = vi.fn();
    const signOut = vi.fn(async () => {
      setPendingIdpLogout("https://idp.example.com/slo?x=1");
    });

    await useAccountLogout()({ signOut, redirectToLogin });

    expect(assign).toHaveBeenCalledWith("https://idp.example.com/slo?x=1");
    expect(redirectToLogin).not.toHaveBeenCalled();
  });

  it("goes to /login for local accounts", async () => {
    const redirectToLogin = vi.fn();
    const signOut = vi.fn(async () => {
      setPendingIdpLogout(null);
    });

    await useAccountLogout()({ signOut, redirectToLogin });

    expect(redirectToLogin).toHaveBeenCalledOnce();
    expect(assign).not.toHaveBeenCalled();
  });

  it("still lands on /login when sign-out fails", async () => {
    const redirectToLogin = vi.fn();
    const signOut = vi.fn(async () => {
      throw new Error("network");
    });

    await expect(
      useAccountLogout()({ signOut, redirectToLogin }),
    ).rejects.toThrow("network");

    expect(redirectToLogin).toHaveBeenCalledOnce();
    expect(assign).not.toHaveBeenCalled();
  });
});
