import React, { useEffect, useId, useState } from "react";
import { Badge, Paper, Switch, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { InfoTooltip } from "@editor/ui/InfoTooltip";
import {
  type MissingRecentFilesSetting,
  getMissingRecentFilesSetting,
  setMissingRecentFilesSetting,
} from "@editor/services/missingRecentFilesSetting";

export const MissingRecentFilesSettings: React.FC = () => {
  const { t } = useTranslation();
  const labelId = useId();
  const [setting, setSetting] = useState<MissingRecentFilesSetting | null>(
    null,
  );

  useEffect(() => {
    let cancelled = false;
    getMissingRecentFilesSetting()
      .then((value) => {
        if (!cancelled) setSetting(value);
      })
      .catch((error) =>
        console.error("[MissingRecentFilesSettings] read failed:", error),
      );
    return () => {
      cancelled = true;
    };
  }, []);

  if (!setting) return null;

  const handleChange = (enabled: boolean) => {
    const previous = setting;
    setSetting({ ...setting, enabled });
    setMissingRecentFilesSetting(enabled).catch((error) => {
      console.error("[MissingRecentFilesSettings] save failed:", error);
      setSetting(previous);
    });
  };

  return (
    <Paper withBorder p="md" radius="md">
      <div
        id="setting-remove-missing-recent-files"
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <div style={{ flex: 1, minWidth: 0 }}>
          <Text id={labelId} fw={500} size="sm">
            {t(
              "settings.general.removeMissingRecentFiles",
              "Remove deleted files from recents",
            )}{" "}
            {setting.locked && (
              <Badge
                component="span"
                color="blue"
                variant="light"
                size="sm"
                radius="sm"
              >
                {t(
                  "settings.general.managedByAdmin",
                  "Managed by administrator",
                )}
              </Badge>
            )}{" "}
            <InfoTooltip
              label={
                setting.locked
                  ? t(
                      "settings.general.removeMissingRecentFilesLockedDescription",
                      "Your administrator has set this on this machine. Contact them to change it.",
                    )
                  : t(
                      "settings.general.removeMissingRecentFilesDescription",
                      "When a file is deleted from disk, remove it from recents even if you edited it here. Files with unsaved changes are kept.",
                    )
              }
            />
          </Text>
        </div>
        <Switch
          aria-labelledby={labelId}
          checked={setting.enabled}
          disabled={setting.locked}
          onChange={(event) => handleChange(event.currentTarget.checked)}
        />
      </div>
    </Paper>
  );
};
