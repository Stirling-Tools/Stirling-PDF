// @vitest-environment jsdom
import { describe, expect, test } from "vitest";
import { render } from "@testing-library/react";
import { TooltipContent } from "@editor/components/shared/tooltip/TooltipContent";

describe("TooltipContent markup handling", () => {
  test("renders translated inline tags as elements without parsing arbitrary HTML", () => {
    const { container } = render(
      <TooltipContent
        tips={[
          {
            description:
              'Type <code>{n}</code> and <img src=x onerror="alert(1)">; <script>alert(1)</script>',
            bullets: [
              "<strong>1,3,5</strong> selects pages",
              '<a href="javascript:alert(1)">click</a>',
            ],
          },
        ]}
      />,
    );

    expect(container.querySelector("code")?.textContent).toBe("{n}");
    expect(container.querySelector("strong")?.textContent).toBe("1,3,5");
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("a")).toBeNull();
    expect(container.textContent).toContain('<img src=x onerror="alert(1)">');
    expect(container.textContent).toContain(
      '<a href="javascript:alert(1)">click</a>',
    );
  });
});
