import { useState } from "react";
import {
  Group,
  NumberInput,
  Select,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import { useTranslation } from "react-i18next";
import { InfoTooltip } from "@editor/ui/InfoTooltip";
import type { Pkcs11LibraryInfo } from "@editor/services/hardwareSigningService";

const CUSTOM_LIBRARY_VALUE = "__custom__";

interface TokenAdvancedProps {
  libraries: Pkcs11LibraryInfo[];
  /** Detected by the backend; anything else in `libraries` was located by hand. */
  detectedPaths: string[];
  libraryPath: string;
  slot?: number;
  /** Opened from "Locate it": start on a path field with focus. */
  locate: boolean;
  onLibraryChange: (path: string) => void;
  onSlotChange: (slot: number | undefined) => void;
  disabled: boolean;
}

/** Card software and slot: the plumbing almost nobody needs, kept out of the main flow. */
const TokenAdvanced = ({
  libraries,
  detectedPaths,
  libraryPath,
  slot,
  locate,
  onLibraryChange,
  onSlotChange,
  disabled,
}: TokenAdvancedProps) => {
  const { t } = useTranslation();
  const [custom, setCustom] = useState(
    locate || (Boolean(libraryPath) && !detectedPaths.includes(libraryPath)),
  );
  const options = [
    ...libraries
      .filter((l) => detectedPaths.includes(l.path))
      .map((l) => ({ value: l.path, label: l.name })),
    {
      value: CUSTOM_LIBRARY_VALUE,
      label: t("certSign.signer.otherLocation", "Other location…"),
    },
  ];

  return (
    <Stack gap="xs" className="signer-advanced" data-testid="signer-advanced">
      {detectedPaths.length > 0 && (
        <Select
          size="xs"
          label={t("certSign.signer.software", "Card software")}
          data={options}
          value={custom ? CUSTOM_LIBRARY_VALUE : libraryPath || null}
          onChange={(value) => {
            if (value === CUSTOM_LIBRARY_VALUE) {
              setCustom(true);
              onLibraryChange("");
            } else if (value) {
              setCustom(false);
              onLibraryChange(value);
            }
          }}
          allowDeselect={false}
          comboboxProps={{ withinPortal: false }}
          disabled={disabled}
        />
      )}
      {custom ? (
        <TextInput
          size="xs"
          label={t("certSign.signer.softwarePath", "Card software path")}
          placeholder={t(
            "certSign.signer.softwarePathPlaceholder",
            ".dll, .so or .dylib path",
          )}
          value={libraryPath}
          autoFocus={locate}
          onChange={(e) => onLibraryChange(e.currentTarget.value)}
          disabled={disabled}
          data-testid="signer-driver-path"
        />
      ) : (
        libraryPath && (
          <Text size="xs" c="dimmed" truncate="start" title={libraryPath}>
            {libraryPath}
          </Text>
        )
      )}
      <NumberInput
        size="xs"
        label={
          <Group gap={4} wrap="nowrap" component="span">
            {t("certSign.signer.slot", "Slot")}
            <InfoTooltip
              label={t(
                "certSign.signer.slotHint",
                "Only needed when more than one key is plugged in.",
              )}
            />
          </Group>
        }
        placeholder={t("certSign.signer.slotAuto", "Auto")}
        value={slot ?? ""}
        onChange={(v) =>
          onSlotChange(v === "" || v == null ? undefined : Number(v))
        }
        min={0}
        allowDecimal={false}
        disabled={disabled}
      />
    </Stack>
  );
};

export default TokenAdvanced;
