/** Left panel for "create" mode; drawing happens in FormFieldCreationOverlay. */
import { Text, Group } from "@mantine/core";
import { Tooltip } from "@editor/components/shared/Tooltip";
import { Button } from "@editor/ui/Button";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { Banner } from "@editor/ui/Banner";
import { useTranslation } from "react-i18next";
import { Icon } from "@editor/ui/Icon";
import { useFormFill } from "@editor/tools/formFill/FormFillContext";
import {
  CREATABLE_FIELD_TYPES,
  type CreatableFieldType,
} from "@editor/tools/formFill/types";
import { FIELD_TYPE_ICON } from "@editor/tools/formFill/fieldMeta";
import { PendingFields } from "@editor/tools/formFill/PendingFields";
import { SkippedEditsAlert } from "@editor/tools/formFill/SkippedEditsAlert";
import styles from "@editor/tools/formFill/FormFill.module.css";

const TYPE_LABEL: Record<
  CreatableFieldType,
  { key: string; fallback: string }
> = {
  text: { key: "formFill.fieldTypes.text", fallback: "Text" },
  checkbox: { key: "formFill.fieldTypes.checkbox", fallback: "Checkbox" },
  combobox: { key: "formFill.fieldTypes.combobox", fallback: "Dropdown" },
  listbox: { key: "formFill.fieldTypes.listbox", fallback: "List box" },
  radio: { key: "formFill.fieldTypes.radio", fallback: "Radio" },
  button: { key: "formFill.fieldTypes.button", fallback: "Button" },
  signature: { key: "formFill.fieldTypes.signature", fallback: "Signature" },
};

/** Shows the drawn fields without their editing outlines while held. */
export function HoldToPreviewButton() {
  const { t } = useTranslation();
  const { pendingFields, setPreviewing } = useFormFill();
  return (
    <Tooltip
      content={t(
        "formFill.create.previewHelp",
        "Hold to see the fields as they will look once added, without the editing outlines.",
      )}
      delay={250}
      maxWidth={260}
      position="top"
      arrow
    >
      <ActionIcon
        variant="secondary"
        size="md"
        disabled={pendingFields.length === 0}
        aria-label={t("formFill.create.preview", "Hold to preview")}
        data-testid="form-create-preview"
        // Held, not toggled: releasing always restores the editing view, so preview
        // cannot be left switched on by accident.
        onPointerDown={() => setPreviewing(true)}
        onPointerUp={() => setPreviewing(false)}
        onPointerLeave={() => setPreviewing(false)}
        onPointerCancel={() => setPreviewing(false)}
        onBlur={() => setPreviewing(false)}
      >
        <Icon name="eye" size={20} />
      </ActionIcon>
    </Tooltip>
  );
}

export function FormFieldCreatePanel() {
  const { t } = useTranslation();
  const typeLabel = (type: CreatableFieldType) =>
    t(TYPE_LABEL[type].key, TYPE_LABEL[type].fallback);
  const { creationType, setCreationType } = useFormFill();

  return (
    <div className={styles.root}>
      <div className={styles.header}>
        <Text size="xs" c="dimmed">
          {t(
            "formFill.create.hint",
            "Pick a field type, then draw it on the page.",
          )}
        </Text>

        <Group gap={6} wrap="wrap">
          {CREATABLE_FIELD_TYPES.map((type) => {
            const armed = creationType === type;
            return (
              <Button
                key={type}
                size="sm"
                variant={armed ? "primary" : "secondary"}
                leftSection={<Icon name={FIELD_TYPE_ICON[type]} size={16} />}
                onClick={() => setCreationType(armed ? null : type)}
                data-testid={`form-create-type-${type}`}
              >
                {typeLabel(type)}
              </Button>
            );
          })}
        </Group>

        {creationType && (
          <Banner
            tone="info"
            icon={<Icon name="locate-fixed" size={16} />}
            description={t(
              "formFill.create.placing",
              "Draw a {{type}} field on the page.",
              { type: typeLabel(creationType) },
            )}
            action={
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setCreationType(null)}
              >
                {t("formFill.create.stop", "Stop")}
              </Button>
            }
          />
        )}

        <SkippedEditsAlert />
      </div>

      <PendingFields />
    </div>
  );
}

export default FormFieldCreatePanel;
