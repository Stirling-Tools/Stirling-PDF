// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { renderHook } from "@testing-library/react";
// Resolves to the hosted edition (src/processor/cloud) via the saas @processor cascade.
import { useAdminNavVisible } from "@processor/hooks/useAdminNavVisible";

describe("useAdminNavVisible (SaaS)", () => {
  it("keeps admin-gated entries visible, since the billing page renders for any member", () => {
    expect(renderHook(() => useAdminNavVisible()).result.current).toBe(true);
  });
});
