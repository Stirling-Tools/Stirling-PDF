// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { useFleetStatsAccess } from "@processor/hooks/useFleetStatsAccess";

const state = vi.hoisted<{
  auth: {
    loading: boolean;
    error: Error | null;
    session: object | null;
    user: { id: string } | null;
    isAnonymous: boolean;
  };
}>(() => ({
  auth: {
    loading: false,
    error: null,
    session: {},
    user: { id: "member" },
    isAnonymous: false,
  },
}));
vi.mock("@editor/auth/UseSession", () => ({ useAuth: () => state.auth }));

beforeEach(() => {
  state.auth = {
    loading: false,
    error: null,
    session: {},
    user: { id: "member" },
    isAnonymous: false,
  };
});

it("allows a signed-in SaaS member without requiring an admin role", () => {
  expect(renderHook(() => useFleetStatsAccess()).result.current).toBe("member");
});

it.each([
  { loading: true },
  { session: null },
  { user: null },
  { isAnonymous: true },
  { error: new Error("Session unavailable") },
])("denies an unresolved or anonymous SaaS session: %j", (override) => {
  Object.assign(state.auth, override);
  expect(renderHook(() => useFleetStatsAccess()).result.current).toBeNull();
});
