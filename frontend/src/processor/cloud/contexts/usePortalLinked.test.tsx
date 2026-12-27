// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
// Resolves to the hosted edition (src/processor/cloud/contexts) via the saas @processor cascade.
import { usePortalLinked } from "@processor/contexts/usePortalLinked";

function Probe() {
  return <span data-testid="linked">{String(usePortalLinked())}</span>;
}

describe("usePortalLinked (SaaS)", () => {
  it("is always true — no account-link step, no LinkProvider needed", () => {
    // Renders with no LinkProvider in the tree: the SaaS override must not read it.
    const { getByTestId } = render(<Probe />);
    expect(getByTestId("linked").textContent).toBe("true");
  });
});
