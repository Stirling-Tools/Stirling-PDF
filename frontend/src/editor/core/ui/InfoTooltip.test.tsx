// @vitest-environment jsdom
import { MantineProvider } from "@mantine/core";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InfoTooltip } from "@editor/ui/InfoTooltip";
import {
  SidebarProvider,
  useSidebarContext,
} from "@editor/contexts/SidebarContext";

const rect = (left: number, top: number, width: number, height: number) =>
  ({
    x: left,
    y: top,
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    toJSON: () => ({}),
  }) as DOMRect;

function SidebarGuide() {
  const { sidebarRefs } = useSidebarContext();
  return (
    <div ref={sidebarRefs.toolPanelRef} data-testid="tool-panel">
      <InfoTooltip
        title="Compress guide"
        label="Choose how aggressively to compress."
        sidebarTooltip
      />
    </div>
  );
}

describe("InfoTooltip sidebar placement", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("pins beside the right tool panel and centres the close button in the header", async () => {
    const originalRect = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        if (this.classList.contains("sui-info-panel")) {
          return rect(0, 0, 400, 300);
        }
        if (this.getAttribute("data-testid") === "tool-panel") {
          return rect(700, 0, 320, 800);
        }
        if (this.getAttribute("aria-haspopup") === "dialog") {
          return rect(800, 100, 24, 24);
        }
        return originalRect.call(this);
      },
    );

    render(
      <MantineProvider env="test">
        <SidebarProvider>
          <SidebarGuide />
        </SidebarProvider>
      </MantineProvider>,
    );

    fireEvent.click(screen.getByRole("button"));
    const panel = await screen.findByRole("dialog");

    await waitFor(() => expect(panel.style.left).toBe("280px"));
    expect(panel.style.top).toBe("100px");
    expect(panel.style.position).toBe("fixed");
    expect(panel.className).toContain("sui-info-panel--sidebar");
    expect(
      panel.querySelector(".sui-info-panel__header .sui-info-panel__close"),
    ).not.toBeNull();

    fireEvent.pointerDown(document.body);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
