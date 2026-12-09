import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { alert } from "@editor/components/toast";
import { isMacLike } from "@editor/utils/hotkeys";
import type { RevealInFileManager } from "@editor-core/extensions/revealInFileManager";

/** Read synchronously from the user agent: the async OS lookup would make the
 *  label change under the user's pointer in a menu that has just opened. */
function fileManagerLabel(t: TFunction): string {
  if (isMacLike()) return t("revealInFileManager.finder", "Show in Finder");
  if (/windows/i.test(navigator.userAgent)) {
    return t("revealInFileManager.fileExplorer", "Show in File Explorer");
  }
  return t("revealInFileManager.folder", "Show in folder");
}

export function useRevealInFileManager(): RevealInFileManager {
  const { t } = useTranslation();

  return useMemo(
    () => ({
      label: fileManagerLabel(t),
      reveal: (path: string) => {
        revealItemInDir(path).catch((error: unknown) => {
          console.warn("[revealInFileManager] reveal failed", error);
          alert({
            alertType: "error",
            title: t(
              "revealInFileManager.failed",
              "Could not find this on disk",
            ),
            body: path,
            privateBody: true,
            expandable: false,
          });
        });
      },
    }),
    [t],
  );
}
