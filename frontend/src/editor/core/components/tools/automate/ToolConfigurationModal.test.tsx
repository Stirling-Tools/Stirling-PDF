import { describe, expect, test, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MantineProvider, TextInput } from "@mantine/core";
import ToolConfigurationModal from "@editor/components/tools/automate/ToolConfigurationModal";
import type { ToolRegistry } from "@editor/data/toolsTaxonomy";
import type {
  ErasedToolParams,
  ToolAutomationSettingsProps,
} from "@editor/hooks/tools/shared/toolOperationTypes";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (_key: string, fallback: string) => fallback,
  }),
}));

function PrefixSettings({
  parameters,
  onParameterChange,
}: ToolAutomationSettingsProps<ErasedToolParams>) {
  return (
    <TextInput
      label="Prefix"
      value={(parameters.prefix as string) ?? ""}
      onChange={(event) =>
        onParameterChange("prefix", event.currentTarget.value)
      }
    />
  );
}

const registry = {
  autoRename: { name: "Auto Rename", automationSettings: PrefixSettings },
} as unknown as Partial<ToolRegistry>;

function modal(parameters: ErasedToolParams, onSave: () => void) {
  return (
    <MantineProvider env="test">
      <ToolConfigurationModal
        opened
        tool={{
          id: "1",
          operation: "autoRename",
          name: "Auto Rename",
          parameters,
        }}
        onSave={onSave}
        onCancel={() => {}}
        toolRegistry={registry}
      />
    </MantineProvider>
  );
}

describe("ToolConfigurationModal", () => {
  test("keeps the user's edits when the step's parameters change while open", () => {
    const onSave = vi.fn();
    const { rerender } = render(modal({ prefix: "a-" }, onSave));

    fireEvent.change(screen.getByLabelText("Prefix"), {
      target: { value: "mine-" },
    });
    rerender(modal({ prefix: "resolved-" }, onSave));

    expect(screen.getByLabelText("Prefix")).toHaveValue("mine-");
    fireEvent.click(screen.getByRole("button", { name: /Save Configuration/ }));
    expect(onSave).toHaveBeenCalledWith({ prefix: "mine-" });
  });
});
