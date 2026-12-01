/**
 * Property form shared by the create and modify panels; reports edits as partial patches.
 */
import { useState, type ReactNode } from "react";
import {
  Stack,
  TextInput,
  NumberInput,
  Select,
  Checkbox,
  Group,
  Text,
} from "@mantine/core";
import { Banner } from "@editor/ui/Banner";
import { Button } from "@editor/ui/Button";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { Collapsible } from "@editor/ui/Collapsible";
import { useTranslation } from "react-i18next";
import { Icon } from "@editor/ui/Icon";
import { ToolInfoTooltip } from "@editor/components/tools/shared/ToolInfoTooltip";
import NumberInputWithUnit from "@editor/components/tools/shared/NumberInputWithUnit";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";
import { infoLabelProps } from "@editor/components/tools/shared/infoLabel";

export interface EditableFieldProps {
  name?: string;
  label?: string;
  type: string;
  defaultValue?: string;
  tooltip?: string;
  fontSize?: number;
  optionGap?: number;
  optionSize?: number;
  required?: boolean;
  readOnly?: boolean;
  multiline?: boolean;
  multiSelect?: boolean;
  options?: string[];
  maxLength?: number;
  buttonAction?: string;
}

interface FormFieldPropertyEditorProps {
  value: EditableFieldProps;
  onChange: (patch: Partial<EditableFieldProps>) => void;
  /** Show the field-name input (create mode). */
  showName?: boolean;
  /** Allow changing the field type (modify mode). */
  allowTypeChange?: boolean;
  /** Extra controls appended to the collapsed "More options" section. */
  moreOptions?: ReactNode;
}

const TYPE_LABEL: Record<string, { key: string; fallback: string }> = {
  text: { key: "formFill.fieldTypes.text", fallback: "Text" },
  checkbox: { key: "formFill.fieldTypes.checkbox", fallback: "Checkbox" },
  combobox: { key: "formFill.fieldTypes.combobox", fallback: "Dropdown" },
  listbox: { key: "formFill.fieldTypes.listbox", fallback: "List box" },
  radio: { key: "formFill.fieldTypes.radioGroup", fallback: "Radio group" },
  button: { key: "formFill.fieldTypes.button", fallback: "Button" },
  signature: { key: "formFill.fieldTypes.signature", fallback: "Signature" },
};

// Type-change is only safe between the "simple" single-widget types; retyping
// into radio/button/signature needs dedicated creation, so it's create-only.
const TYPE_CHANGE_OPTIONS = ["text", "checkbox", "combobox", "listbox"];

/** Split a stored buttonAction string into a kind + optional url. */
function parseButtonAction(action: string | undefined): {
  kind: string;
  url: string;
} {
  if (!action) return { kind: "none", url: "" };
  if (action === "reset") return { kind: "reset", url: "" };
  if (action === "print") return { kind: "print", url: "" };
  if (action.startsWith("uri:")) return { kind: "uri", url: action.slice(4) };
  if (action.startsWith("submit:"))
    return { kind: "submit", url: action.slice(7) };
  return { kind: "none", url: "" };
}

function buildButtonAction(kind: string, url: string): string {
  switch (kind) {
    case "reset":
      return "reset";
    case "print":
      return "print";
    case "uri":
      return `uri:${url}`;
    case "submit":
      return `submit:${url}`;
    default:
      return "";
  }
}

function optionalNumber(v: number | string): number | undefined {
  return typeof v === "number" ? v : undefined;
}

interface OptionsEditorProps {
  options: string[];
  onChange: (options: string[]) => void;
}

function OptionsEditor({ options, onChange }: OptionsEditorProps) {
  const { t } = useTranslation();
  const update = (index: number, next: string) =>
    onChange(options.map((opt, i) => (i === index ? next : opt)));
  return (
    <Stack gap="xs">
      <Group gap={4} wrap="nowrap">
        <Text size="sm" fw={500}>
          {t("formFill.editor.options", "Options")}
        </Text>
        <ToolInfoTooltip
          label={t(
            "formFill.editor.optionsHelp",
            "The choices offered in the list. Each one is stored as typed, so keep them short and distinct.",
          )}
        />
      </Group>
      {options.length === 0 && (
        <Text size="sm" c="dimmed">
          {t("formFill.editor.optionsEmpty", "Add at least one option.")}
        </Text>
      )}
      {options.map((opt, i) => (
        <Group key={i} gap="xs" wrap="nowrap">
          <TextInput
            style={{ flex: 1 }}
            value={opt}
            className={privateContentClassName}
            placeholder={t(
              "formFill.editor.optionPlaceholder",
              "Option {{n}}",
              {
                n: i + 1,
              },
            )}
            onChange={(e) => update(i, e.currentTarget.value)}
          />
          <ActionIcon
            variant="tertiary"
            accent="danger"
            aria-label={t("formFill.editor.removeOption", "Remove option")}
            onClick={() => onChange(options.filter((_, j) => j !== i))}
          >
            <Icon name="trash" size={16} />
          </ActionIcon>
        </Group>
      ))}
      <Button
        size="sm"
        variant="tertiary"
        leftSection={<Icon name="plus" size={14} />}
        onClick={() => onChange([...options, ""])}
      >
        {t("formFill.editor.addOption", "Add option")}
      </Button>
    </Stack>
  );
}

interface ButtonActionInputsProps {
  buttonAction: string | undefined;
  onChange: (buttonAction: string) => void;
}

function ButtonActionInputs({
  buttonAction,
  onChange,
}: ButtonActionInputsProps) {
  const { t } = useTranslation();
  const action = parseButtonAction(buttonAction);
  return (
    <>
      <Select
        label={t("formFill.editor.action", "Button action")}
        value={action.kind}
        data={[
          { value: "none", label: t("formFill.editor.actionNone", "None") },
          {
            value: "reset",
            label: t("formFill.editor.actionReset", "Reset form"),
          },
          { value: "print", label: t("formFill.editor.actionPrint", "Print") },
          { value: "uri", label: t("formFill.editor.actionUri", "Open URL") },
          {
            value: "submit",
            label: t("formFill.editor.actionSubmit", "Submit to URL"),
          },
        ]}
        onChange={(v) => onChange(buildButtonAction(v ?? "none", action.url))}
        comboboxProps={{ withinPortal: true }}
      />
      {(action.kind === "uri" || action.kind === "submit") && (
        <TextInput
          label={t("formFill.editor.actionUrl", "URL")}
          value={action.url}
          className={privateContentClassName}
          onChange={(e) =>
            onChange(buildButtonAction(action.kind, e.currentTarget.value))
          }
        />
      )}
    </>
  );
}

export function FormFieldPropertyEditor({
  value,
  onChange,
  showName = true,
  allowTypeChange = false,
  moreOptions,
}: FormFieldPropertyEditorProps) {
  const { t } = useTranslation();
  const [moreOpen, setMoreOpen] = useState(false);
  const typeLabel = (type: string): string | undefined => {
    const entry = TYPE_LABEL[type];
    return entry ? t(entry.key, entry.fallback) : undefined;
  };
  const hasOptions =
    value.type === "combobox" ||
    value.type === "listbox" ||
    value.type === "radio";
  const isVariableText =
    value.type === "text" ||
    value.type === "combobox" ||
    value.type === "listbox";
  const isText = value.type === "text";
  const isButton = value.type === "button";
  const isSignature = value.type === "signature";
  const isFillable = !isButton && !isSignature;
  const canRetype = TYPE_CHANGE_OPTIONS.includes(value.type);
  // Read-only belongs to an existing field; one being drawn has nothing to protect yet.
  const showReadOnly = isFillable && allowTypeChange;
  const points = t("formFill.editor.pointsUnit", "pt");
  const auto = t("formFill.editor.auto", "Auto");

  return (
    <Stack gap="sm">
      {isSignature && (
        <Banner
          tone="info"
          icon={<Icon name="info" size={16} />}
          description={t(
            "formFill.editor.signatureNote",
            "Placeholder only - you don't sign here. It marks where a signature belongs so a PDF signer (Adobe Acrobat, a signing service, etc.) places the signature in this spot when the document is signed.",
          )}
        />
      )}

      <TextInput
        label={
          isButton
            ? t("formFill.editor.caption", "Button caption")
            : t("formFill.editor.label", "Label")
        }
        value={value.label ?? ""}
        className={privateContentClassName}
        onChange={(e) => onChange({ label: e.currentTarget.value })}
      />

      {/* Above every control the type decides, so a change never moves what is above it. */}
      {allowTypeChange && (
        <Select
          {...infoLabelProps(
            t("formFill.editor.type", "Type"),
            t(
              "formFill.editor.typeHelp",
              "What kind of field this is. Changing it rebuilds the field, so its current value is not carried over.",
            ),
          )}
          value={canRetype ? value.type : null}
          data={TYPE_CHANGE_OPTIONS.map((tp) => ({
            value: tp,
            label: typeLabel(tp) ?? tp,
          }))}
          disabled={!canRetype}
          placeholder={canRetype ? undefined : typeLabel(value.type)}
          onChange={(v) => v && onChange({ type: v })}
          comboboxProps={{ withinPortal: true }}
        />
      )}

      {hasOptions && (
        <OptionsEditor
          options={value.options ?? []}
          onChange={(options) => onChange({ options })}
        />
      )}

      {isButton && (
        <ButtonActionInputs
          buttonAction={value.buttonAction}
          onChange={(buttonAction) => onChange({ buttonAction })}
        />
      )}

      {isFillable && (
        <Stack gap="xs">
          <Checkbox
            {...infoLabelProps(
              t("formFill.editor.required", "Required"),
              t(
                "formFill.editor.requiredHelp",
                "The form cannot be submitted until this field is filled in.",
              ),
            )}
            checked={!!value.required}
            onChange={(e) => onChange({ required: e.currentTarget.checked })}
          />
          {isText && (
            <Checkbox
              {...infoLabelProps(
                t("formFill.editor.multiline", "Multi-line"),
                t(
                  "formFill.editor.multilineHelp",
                  "Allows more than one line of text and wraps at the field's edge.",
                ),
              )}
              checked={!!value.multiline}
              onChange={(e) => onChange({ multiline: e.currentTarget.checked })}
            />
          )}
          {value.type === "listbox" && (
            <Checkbox
              label={t(
                "formFill.editor.multiSelect",
                "Allow multiple selection",
              )}
              checked={!!value.multiSelect}
              onChange={(e) =>
                onChange({ multiSelect: e.currentTarget.checked })
              }
            />
          )}
        </Stack>
      )}

      <Collapsible
        open={moreOpen}
        onToggle={() => setMoreOpen((open) => !open)}
        header={t("formFill.editor.moreOptions", "More options")}
      >
        <Stack gap="sm">
          {showName && (
            <TextInput
              {...infoLabelProps(
                t("formFill.editor.name", "Field name"),
                t(
                  "formFill.editor.nameHelp",
                  "The field's internal name. Used when exporting data or filling the form from another system, so keep it unique and free of spaces.",
                ),
              )}
              value={value.name ?? ""}
              className={privateContentClassName}
              onChange={(e) => onChange({ name: e.currentTarget.value })}
            />
          )}

          {isFillable && (
            <TextInput
              label={t("formFill.editor.defaultValue", "Default value")}
              value={value.defaultValue ?? ""}
              className={privateContentClassName}
              onChange={(e) =>
                onChange({ defaultValue: e.currentTarget.value })
              }
            />
          )}

          <TextInput
            {...infoLabelProps(
              t("formFill.editor.tooltip", "Tooltip"),
              t(
                "formFill.editor.tooltipHelp",
                "The hint shown when someone hovers the field in a PDF reader.",
              ),
            )}
            value={value.tooltip ?? ""}
            className={privateContentClassName}
            onChange={(e) => onChange({ tooltip: e.currentTarget.value })}
          />

          {isVariableText && (
            <NumberInputWithUnit
              label={t("formFill.editor.fontSize", "Font size")}
              value={value.fontSize ?? ""}
              unit={points}
              placeholder={auto}
              min={1}
              max={144}
              onChange={(v) => onChange({ fontSize: optionalNumber(v) })}
            />
          )}

          {isText && (
            <NumberInput
              hideControls
              {...infoLabelProps(
                t("formFill.editor.maxLength", "Max length"),
                t(
                  "formFill.editor.maxLengthHelp",
                  "Caps how many characters fit, drawn as evenly spaced boxes.",
                ),
              )}
              value={value.maxLength ? value.maxLength : ""}
              placeholder={t("formFill.editor.noLimit", "No limit")}
              min={0}
              max={500}
              // 0 is the clear signal; undefined would read as "unchanged" server-side.
              onChange={(v) => onChange({ maxLength: optionalNumber(v) ?? 0 })}
            />
          )}

          {value.type === "radio" && (
            // The group fits the drawn box by default; these are for tightening it by hand.
            <>
              <NumberInputWithUnit
                {...infoLabelProps(
                  t("formFill.editor.optionSize", "Option size"),
                  t(
                    "formFill.editor.optionSizeHelp",
                    "Width and height of each button, in points. Leave blank to fit them to the box you drew.",
                  ),
                )}
                value={value.optionSize ?? ""}
                unit={points}
                placeholder={auto}
                min={1}
                max={144}
                onChange={(v) => onChange({ optionSize: optionalNumber(v) })}
              />
              <NumberInputWithUnit
                {...infoLabelProps(
                  t("formFill.editor.optionGap", "Option spacing"),
                  t(
                    "formFill.editor.optionGapHelp",
                    "Gap between buttons, in points. Leave blank to spread them evenly down the box.",
                  ),
                )}
                value={value.optionGap ?? ""}
                unit={points}
                placeholder={auto}
                min={0}
                max={144}
                onChange={(v) => onChange({ optionGap: optionalNumber(v) })}
              />
            </>
          )}

          {showReadOnly && (
            <Checkbox
              {...infoLabelProps(
                t("formFill.editor.readOnly", "Read-only"),
                t(
                  "formFill.editor.readOnlyHelp",
                  "Shows a value but stops anyone editing it.",
                ),
              )}
              checked={!!value.readOnly}
              onChange={(e) => onChange({ readOnly: e.currentTarget.checked })}
            />
          )}

          {moreOptions}
        </Stack>
      </Collapsible>
    </Stack>
  );
}

export default FormFieldPropertyEditor;
