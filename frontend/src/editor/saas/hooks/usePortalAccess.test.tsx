// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  act,
  renderHook as baseRenderHook,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { qk } from "@editor/query/keys";

const get = vi.fn();
let currentUserId: string | null = null;
let authLoading = false;
let isAnonymous = false;

vi.mock("@editor/services/apiClient", () => ({
  default: {
    get: (...args: unknown[]) => get(...args),
  },
}));

vi.mock("@editor/auth/UseSession", () => ({
  useAuth: () => ({
    user: currentUserId ? { id: currentUserId } : null,
    loading: authLoading,
    isAnonymous,
  }),
}));

const { usePortalAccess, usePortalAccessState } =
  await import("@editor/hooks/usePortalAccess");

function meReturning(portalAccess: boolean) {
  return { data: { user: { portalAccess } } };
}

// A fresh client per render, so one test's cached answer can't satisfy the
// next — each case exercises a cold cache unless it deliberately shares one.
let client: QueryClient;

function renderHook<T>(cb: () => T) {
  return baseRenderHook(cb, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
}

describe("usePortalAccess", () => {
  beforeEach(() => {
    // The hook now remembers the last answer across mounts, so without this a
    // prior test's result seeds the next one.
    localStorage.clear();
    get.mockReset();
    currentUserId = null;
    authLoading = false;
    isAnonymous = false;
    client = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0, staleTime: 0 } },
    });
  });

  it("reports the backend's answer for the signed-in user", async () => {
    currentUserId = "admin-1";
    get.mockResolvedValue(meReturning(true));

    const { result } = renderHook(() => usePortalAccess());

    await waitFor(() => expect(result.current).toBe(true));
  });

  it("skips the access request for guests even with cached access, then queries after signup", async () => {
    currentUserId = "guest-1";
    isAnonymous = true;
    client.setQueryData(qk.portalAccess(currentUserId), true);
    get.mockResolvedValue(meReturning(true));

    const { result, rerender } = renderHook(() => usePortalAccessState());
    expect(result.current).toEqual({ granted: false, settled: true });
    expect(get).not.toHaveBeenCalled();

    isAnonymous = false;
    rerender();
    await waitFor(() => expect(result.current.granted).toBe(true));
    expect(get).toHaveBeenCalledOnce();
  });

  it("does not report a settled denial while the incoming session is loading", async () => {
    authLoading = true;
    const { result, rerender } = renderHook(() => usePortalAccessState());
    expect(result.current.settled).toBe(false);

    currentUserId = "admin-1";
    authLoading = false;
    get.mockResolvedValue(meReturning(false));
    rerender();
    expect(result.current.settled).toBe(false);
    await waitFor(() =>
      expect(result.current).toEqual({ granted: false, settled: true }),
    );
  });

  it("does not give a signed-out mount access from the previous browser cache", async () => {
    currentUserId = "admin-1";
    get.mockResolvedValue(meReturning(true));
    const first = renderHook(() => usePortalAccessState());
    await waitFor(() =>
      expect(first.result.current).toEqual({ granted: true, settled: true }),
    );
    first.unmount();

    currentUserId = null;
    client.clear();
    const signedOut = renderHook(() => usePortalAccessState());
    expect(signedOut.result.current).toEqual({ granted: false, settled: true });
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("marks a cached answer unsettled while the incoming view revalidates it", async () => {
    currentUserId = "admin-1";
    get.mockResolvedValue(meReturning(true));
    client.setDefaultOptions({ queries: { retry: false, gcTime: Infinity } });
    const first = renderHook(() => usePortalAccessState());
    await waitFor(() => expect(first.result.current.settled).toBe(true));
    first.unmount();

    let resolveAccess = (_value: ReturnType<typeof meReturning>) => {};
    get.mockReturnValue(
      new Promise<ReturnType<typeof meReturning>>((resolve) => {
        resolveAccess = resolve;
      }),
    );
    const next = renderHook(() => usePortalAccessState());
    expect(next.result.current).toEqual({ granted: true, settled: false });

    await act(async () => resolveAccess(meReturning(false)));
    await waitFor(() =>
      expect(next.result.current).toEqual({ granted: false, settled: true }),
    );
  });

  it("re-asks the backend when a different user signs in without a reload", async () => {
    // An admin gets a yes...
    currentUserId = "admin-1";
    get.mockResolvedValue(meReturning(true));
    const { result, rerender } = renderHook(() => usePortalAccess());
    await waitFor(() => expect(result.current).toBe(true));

    // ...then Supabase swaps the identity in place (signed out in another
    // tab, revoked session, new sign-in) — no page load in between.
    currentUserId = "member-2";
    get.mockResolvedValue(meReturning(false));
    rerender();

    // The member must not inherit the admin's answer.
    await waitFor(() => expect(result.current).toBe(false));
    expect(get).toHaveBeenCalledTimes(2);
  });

  it("drops the answer when the user signs out", async () => {
    currentUserId = "admin-1";
    get.mockResolvedValue(meReturning(true));
    const { result, rerender } = renderHook(() => usePortalAccess());
    await waitFor(() => expect(result.current).toBe(true));

    currentUserId = null;
    rerender();

    await waitFor(() => expect(result.current).toBe(false));
  });

  it("reports no access, and asks nothing, for a guest", () => {
    currentUserId = null;

    const { result } = renderHook(() => usePortalAccess());

    expect(result.current).toBe(false);
    expect(get).not.toHaveBeenCalled();
  });

  it("treats a failed lookup as no access, and a later mount asks again", async () => {
    currentUserId = "admin-1";
    get.mockRejectedValueOnce(new Error("401"));
    const first = renderHook(() => usePortalAccess());
    await waitFor(() => expect(get).toHaveBeenCalledTimes(1));
    expect(first.result.current).toBe(false);
    first.unmount();

    // The failure isn't sticky — a cold cache asks again.
    client.clear();
    get.mockResolvedValue(meReturning(true));
    const second = renderHook(() => usePortalAccess());
    await waitFor(() => expect(second.result.current).toBe(true));
  });

  it("shows the last known answer at first paint, then revalidates", async () => {
    // What stops the switcher and the footer's "Open ..." row popping in a
    // request late on every mount.
    currentUserId = "admin-1";
    get.mockResolvedValue(meReturning(true));
    const first = renderHook(() => usePortalAccess());
    await waitFor(() => expect(first.result.current).toBe(true));
    first.unmount();

    client.clear();
    get.mockResolvedValue(meReturning(false));
    const second = renderHook(() => usePortalAccess());
    // Seeded from the remembered answer before the request lands...
    expect(second.result.current).toBe(true);
    // ...and corrected once the backend disagrees.
    await waitFor(() => expect(second.result.current).toBe(false));
  });

  it("ignores a response that lands after unmount", async () => {
    currentUserId = "admin-1";
    let resolveMe: (v: unknown) => void = () => {};
    get.mockReturnValue(
      new Promise((resolve) => {
        resolveMe = resolve;
      }),
    );

    const { result, unmount } = renderHook(() => usePortalAccess());
    unmount();
    resolveMe(meReturning(true));

    // No state update on an unmounted hook (React would warn); the stale
    // answer is simply dropped.
    expect(result.current).toBe(false);
  });
});
