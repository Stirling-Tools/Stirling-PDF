// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MantineProvider, Menu } from "@mantine/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RevealInFileManagerMenuItem } from "@editor/components/shared/RevealInFileManagerMenuItem";
import type { RevealInFileManager } from "@editor/extensions/revealInFileManager";

const reveal = vi.fn();
const fileManager = vi.hoisted(() => ({
  current: null as RevealInFileManager | null,
}));

vi.mock("@editor/extensions/revealInFileManager", () => ({
  useRevealInFileManager: () => fileManager.current,
}));

function renderItem(path: string | undefined) {
  render(
    <MantineProvider>
      <Menu opened>
        <Menu.Target>
          <button type="button">Actions</button>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Item>Download</Menu.Item>
          <RevealInFileManagerMenuItem path={path} />
        </Menu.Dropdown>
      </Menu>
    </MantineProvider>,
  );
}

describe("RevealInFileManagerMenuItem", () => {
  beforeEach(() => {
    reveal.mockClear();
    fileManager.current = { label: "Show in Finder", reveal };
  });
  afterEach(cleanup);

  it("reveals the path in the file manager", () => {
    renderItem("/Users/ada/report.pdf");

    fireEvent.click(screen.getByRole("menuitem", { name: "Show in Finder" }));

    expect(reveal).toHaveBeenCalledWith("/Users/ada/report.pdf");
  });

  it("is absent for a file with nothing on disk", () => {
    renderItem(undefined);

    expect(screen.queryByTestId("reveal-in-file-manager")).toBeNull();
  });

  it("is absent where there is no file manager", () => {
    fileManager.current = null;
    renderItem("/Users/ada/report.pdf");

    expect(screen.queryByTestId("reveal-in-file-manager")).toBeNull();
  });
});
