/**
 * Reports edits the backend could not apply. The mutating endpoints return the
 * PDF itself, so partial failures arrive in a response header, not the body.
 */
import { List, Text } from "@mantine/core";
import { Banner } from "@editor/ui/Banner";
import { Icon } from "@editor/ui/Icon";
import { useTranslation } from "react-i18next";
import { useFormFill } from "@editor/tools/formFill/FormFillContext";

export function SkippedEditsAlert() {
  const { t } = useTranslation();
  const { skippedEdits, skippedTotal, clearSkippedEdits } = useFormFill();

  if (skippedEdits.length === 0) return null;

  return (
    <Banner
      tone="warning"
      icon={<Icon name="triangle-alert" size={16} />}
      onDismiss={clearSkippedEdits}
      title={t("formFill.skippedEdits", {
        count: Math.max(skippedTotal, skippedEdits.length),
        defaultValue: "{{count}} changes could not be applied:",
      })}
    >
      <List size="xs" spacing={2} mt={4}>
        {skippedEdits.map((skip, index) => (
          <List.Item key={`${skip.operation}-${skip.target ?? index}`}>
            <Text size="xs">
              {skip.target ? `${skip.target}: ` : ""}
              {skip.reason}
            </Text>
          </List.Item>
        ))}
      </List>
      {skippedTotal > skippedEdits.length && (
        <Text size="xs" c="dimmed" mt={4}>
          {t("formFill.skippedEditsTruncated", "{{count}} more not listed.", {
            count: skippedTotal - skippedEdits.length,
          })}
        </Text>
      )}
    </Banner>
  );
}

export default SkippedEditsAlert;
