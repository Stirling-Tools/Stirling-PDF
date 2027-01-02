import React from "react";
import { Stack, Checkbox } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { MergeParameters } from "@editor/hooks/tools/merge/useMergeParameters";

interface MergeSettingsProps {
  parameters: MergeParameters;
  onParameterChange: <K extends keyof MergeParameters>(
    key: K,
    value: MergeParameters[K],
  ) => void;
  disabled?: boolean;
}

const MergeSettings: React.FC<MergeSettingsProps> = ({
  parameters,
  onParameterChange,
  disabled = false,
}) => {
  const { t } = useTranslation();

  return (
    <Stack gap="md">
      <Checkbox
        label={t(
          "merge.removeDigitalSignature.label",
          "Remove digital signature in the merged file?",
        )}
        checked={parameters.removeDigitalSignature}
        onChange={(event) =>
          onParameterChange(
            "removeDigitalSignature",
            event.currentTarget.checked,
          )
        }
        disabled={disabled}
      />

      <Checkbox
        label={t(
          "merge.generateBookmarks.label",
          "Add a bookmark for each file",
        )}
        checked={parameters.generateBookmarks}
        onChange={(event) =>
          onParameterChange("generateBookmarks", event.currentTarget.checked)
        }
        disabled={disabled}
      />

      <Checkbox
        label={t(
          "merge.generateTableOfContentsPage.label",
          "Add a contents page listing each file",
        )}
        checked={parameters.generateTableOfContentsPage}
        onChange={(event) =>
          onParameterChange(
            "generateTableOfContentsPage",
            event.currentTarget.checked,
          )
        }
        disabled={disabled}
      />

      <Checkbox
        label={t(
          "merge.interleave.label",
          "Alternate pages between files (interleave)",
        )}
        description={t(
          "merge.interleave.description",
          "Mix pages one by one from each file (e.g. Page 1 of File 1, Page 1 of File 2, ...).",
        )}
        checked={parameters.interleave}
        onChange={(event) =>
          onParameterChange("interleave", event.currentTarget.checked)
        }
        disabled={disabled}
      />

      <Checkbox
        pl="md"
        label={t(
          "merge.reverseEvenFiles.label",
          "Reverse every second file (duplex scan)",
        )}
        description={t(
          "merge.reverseEvenFiles.description",
          "Reverse page order of the 2nd, 4th, ... files when interleaving single-sided duplex scans.",
        )}
        checked={parameters.reverseEvenFiles}
        onChange={(event) =>
          onParameterChange("reverseEvenFiles", event.currentTarget.checked)
        }
        disabled={disabled || !parameters.interleave}
      />
    </Stack>
  );
};

export default MergeSettings;
