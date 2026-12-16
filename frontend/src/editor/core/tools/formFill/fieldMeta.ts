/** Icon for each field type, shared by every Form Editor panel. */
import type { FormFieldType } from "@editor/tools/formFill/types";
import type { IconName } from "@editor/ui/Icon";

export const FIELD_TYPE_ICON: Record<FormFieldType, IconName> = {
  text: "type",
  checkbox: "square-check",
  combobox: "circle-chevron-down",
  listbox: "list",
  radio: "radio-checked",
  button: "pen-tool",
  signature: "pen-tool",
};
