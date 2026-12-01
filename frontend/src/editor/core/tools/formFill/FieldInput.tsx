/**
 * Self-subscribing form field input: each instance reads its own value via
 * useFieldValue(), so only the edited widget re-renders on a keystroke.
 */
import { useCallback, memo, type ReactNode } from "react";
import {
  TextInput,
  Textarea,
  Checkbox,
  Radio,
  Select,
  MultiSelect,
  Stack,
} from "@mantine/core";
import { useFieldValue } from "@editor/tools/formFill/FormFillContext";
import type { FormField } from "@editor/tools/formFill/types";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";
import styles from "@editor/tools/formFill/FormFill.module.css";

// Dropdowns portal out of the field container, and their options are the PDF's.
const PRIVATE_DROPDOWN = { classNames: { dropdown: privateContentClassName } };

function choiceData(field: FormField) {
  return (field.options || []).map((opt, idx) => ({
    value: opt,
    label: (field.displayOptions && field.displayOptions[idx]) || opt,
  }));
}

function FieldInputInner({
  field,
  value,
  error,
  onValueChange,
}: {
  field: FormField;
  value: string;
  error?: string;
  onValueChange: (fieldName: string, value: string) => void;
}) {
  const onChange = useCallback(
    (v: string) => onValueChange(field.name, v),
    [onValueChange, field.name],
  );
  const label = field.label || field.name;
  const shared = {
    label,
    description: field.tooltip || undefined,
    withAsterisk: field.required,
    "aria-required": field.required,
    error,
    disabled: field.readOnly,
  };

  switch (field.type) {
    case "text":
      if (field.multiline) {
        return (
          <Textarea
            {...shared}
            value={value}
            onChange={(e) => onChange(e.currentTarget.value)}
            autosize
            minRows={2}
            maxRows={5}
          />
        );
      }
      return (
        <TextInput
          {...shared}
          value={value}
          onChange={(e) => onChange(e.currentTarget.value)}
        />
      );

    case "checkbox": {
      const exportVal = field.widgets && field.widgets[0]?.exportValue;
      const isChecked = exportVal
        ? value === exportVal || value === "Yes"
        : !!value && value !== "Off";
      const onValue = exportVal || "Yes";
      const checkboxLabel: ReactNode = field.required ? (
        <>
          {label}
          <span className={styles.requiredMark} aria-hidden>
            {" *"}
          </span>
        </>
      ) : (
        label
      );
      return (
        <Checkbox
          label={checkboxLabel}
          description={shared.description}
          error={error}
          aria-required={field.required}
          checked={isChecked}
          onChange={(e) => onChange(e.currentTarget.checked ? onValue : "Off")}
          disabled={field.readOnly}
        />
      );
    }

    case "combobox":
      return (
        <Select
          {...shared}
          data={choiceData(field)}
          value={value || null}
          onChange={(v) => onChange(v || "")}
          clearable
          searchable
          comboboxProps={PRIVATE_DROPDOWN}
        />
      );

    case "listbox": {
      if (field.multiSelect) {
        const selectedValues = value ? value.split(",").filter(Boolean) : [];
        return (
          <MultiSelect
            {...shared}
            data={choiceData(field)}
            value={selectedValues}
            onChange={(vals) => onChange(vals.join(","))}
            searchable
            comboboxProps={PRIVATE_DROPDOWN}
          />
        );
      }
      return (
        <Select
          {...shared}
          data={choiceData(field)}
          value={value || null}
          onChange={(v) => onChange(v || "")}
          clearable
          searchable
          comboboxProps={PRIVATE_DROPDOWN}
        />
      );
    }

    case "radio": {
      const radioOptions = (field.widgets ?? []).map((w, i) => ({
        value: String(i),
        label:
          (field.options && field.options[i]) || w.exportValue || String(i),
      }));
      return (
        <Radio.Group
          label={label}
          description={shared.description}
          withAsterisk={field.required}
          error={error}
          value={value}
          onChange={onChange}
        >
          <Stack gap="xs" mt="xs">
            {radioOptions.map((opt) => (
              <Radio
                key={opt.value}
                value={opt.value}
                required={field.required}
                label={opt.label}
                disabled={field.readOnly}
              />
            ))}
          </Stack>
        </Radio.Group>
      );
    }

    default:
      return (
        <TextInput
          {...shared}
          value={value}
          onChange={(e) => onChange(e.currentTarget.value)}
        />
      );
  }
}

const FieldInputBase = memo(FieldInputInner);

/** Only re-renders when this field's value or error changes. */
export function FieldInput({
  field,
  error,
  onValueChange,
}: {
  field: FormField;
  error?: string;
  onValueChange: (fieldName: string, value: string) => void;
}) {
  const value = useFieldValue(field.name);
  return (
    <FieldInputBase
      field={field}
      value={value}
      error={error}
      onValueChange={onValueChange}
    />
  );
}

export default FieldInput;
