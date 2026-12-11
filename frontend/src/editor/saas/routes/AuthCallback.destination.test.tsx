// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render } from "@testing-library/react";
import AuthCallback from "@editor/routes/AuthCallback";
import { supabase } from "@editor/auth/supabase";
import {
  rememberPendingDestination,
  resetPendingDestinationForTests,
} from "@editor/services/pendingDestination";
import {
  clearPendingConnect,
  rememberPendingConnect,
} from "@editor/routes/pendingConnect";

/*
 * Where a completed sign-in lands. An inserted branch that swallows the no-param
 * case strands every visitor who arrived from a link and had to sign up.
 */

const mockNavigate = vi.fn();
vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual("react-router-dom");
  return { ...actual, useNavigate: () => mockNavigate };
});

vi.mock("@editor/utils/loginLanding", () => ({
  resolveLandingPath: vi.fn().mockResolvedValue("/processor"),
}));

async function arriveAtCallback(search = "") {
  window.history.replaceState({}, "", `/auth/callback${search}`);
  render(<AuthCallback />);
  // The redirect timeout is only scheduled once the awaited session resolves;
  // the async sweep yields to pending promises before each timer, so it still
  // fires, without waiting out the real delay.
  await act(() => vi.runAllTimersAsync());
  expect(mockNavigate).toHaveBeenCalled();
}

function landedOn() {
  const call = mockNavigate.mock.calls.at(-1);
  return call?.[0];
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  resetPendingDestinationForTests();
  mockNavigate.mockClear();
  vi.mocked(supabase.auth.getSession).mockResolvedValue({
    data: { session: { user: { id: "u1" } } },
    error: null,
  } as unknown as Awaited<ReturnType<typeof supabase.auth.getSession>>);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("AuthCallback destination", () => {
  it("prefers an explicit next over anything remembered", async () => {
    rememberPendingDestination("/procurement");
    await arriveAtCallback("?next=%2Fprocessor%2Fusers");
    expect(landedOn()).toBe("/processor/users");
  });

  it("accepts `from`, which the shared 401 handler writes", async () => {
    await arriveAtCallback("?from=%2Fprocessor%2Fusers");
    expect(landedOn()).toBe("/processor/users");
  });

  it("prefers a pending connect request over a remembered destination", async () => {
    rememberPendingConnect("req-1");
    rememberPendingDestination("/procurement");
    await arriveAtCallback();
    expect(landedOn()).toBe("/link?request=req-1");
  });

  it("uses a remembered destination when the URL carries nothing", async () => {
    rememberPendingDestination("/procurement");
    await arriveAtCallback();
    expect(landedOn()).toBe("/procurement");
  });

  it("falls back to the role-based landing when nothing is remembered", async () => {
    await arriveAtCallback();
    expect(landedOn()).toBe("/processor");
  });

  it("refuses an off-origin next and falls back", async () => {
    await arriveAtCallback("?next=%2F%2Fevil.example.com");
    expect(landedOn()).toBe("/processor");
  });

  it("claims the remembered destination even when an explicit next wins", async () => {
    rememberPendingDestination("/procurement");
    await arriveAtCallback("?next=%2Fprocessor%2Fusers");
    expect(landedOn()).toBe("/processor/users");

    resetPendingDestinationForTests();
    mockNavigate.mockClear();
    await arriveAtCallback();
    expect(landedOn()).toBe("/processor");
  });

  it("claims it even when a pending connect request wins", async () => {
    rememberPendingConnect("req-1");
    rememberPendingDestination("/procurement");
    await arriveAtCallback();
    expect(landedOn()).toBe("/link?request=req-1");

    clearPendingConnect();
    resetPendingDestinationForTests();
    mockNavigate.mockClear();
    await arriveAtCallback();
    expect(landedOn()).toBe("/processor");
  });
});
