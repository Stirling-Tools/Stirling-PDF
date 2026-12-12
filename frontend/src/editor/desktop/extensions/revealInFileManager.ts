import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { alert } from "@editor/components/toast";
import { DesktopOs } from "@editor/services/platformService";
import { useDesktopOs } from "@editor/hooks/useDesktopOs";
import type { RevealInFileManager } from "@editor-core/extensions/revealInFileManager";

function fileManagerLabel(os: DesktopOs, t: TFunction): string {
  switch (os) {
    case DesktopOs.Mac:
      return t("revealInFileManager.finder", "Show in Finder");
    case DesktopOs.Windows:
      return t("revealInFileManager.fileExplorer", "Show in File Explorer");
    default:
      return t("revealInFileManager.folder", "Show in folder");
  }
}

export function useRevealInFileManager(): RevealInFileManager | null {
  const { t } = useTranslation();
  const os = useDesktopOs();

  return useMemo(() => {
    if (!os) return null;
    return {
      label: fileManagerLabel(os, t),
      reveal: (path: string) => {
        revealItemInDir(path).catch((error: unknown) => {
          console.warn("[revealInFileManager] reveal failed", error);
          alert({
            alertType: "error",
            title: t(
              "revealInFileManager.failed",
              "Could not show this in the file manager",
            ),
            body: path,
            privateBody: true,
            expandable: false,
          });
        });
      },
    };
  }, [os, t]);
}
