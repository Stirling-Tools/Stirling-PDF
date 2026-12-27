import { useLayoutEffect } from "react";
import { useExportCapability } from "@embedpdf/plugin-export/react";
import { useViewer } from "@editor/contexts/ViewerContext";
import { useDocumentReady } from "@editor/components/viewer/hooks/useDocumentReady";

type ExportApi = NonNullable<
  ReturnType<typeof useExportCapability>["provides"]
>;

/** Re-protects exports when protect is set, else serves the original bytes when given. */
function exportBridgeApi(
  exportApi: ExportApi | null,
  originalFile: Blob | undefined,
  protect: ((bytes: ArrayBuffer) => Promise<ArrayBuffer>) | undefined,
) {
  if (protect && exportApi) {
    return {
      saveAsCopy: () => ({
        toPromise: async () =>
          protect(await exportApi.saveAsCopy().toPromise()),
      }),
    };
  }
  if (originalFile) {
    return {
      saveAsCopy: () => ({
        toPromise: () => originalFile.arrayBuffer(),
      }),
    };
  }
  return exportApi!;
}

/** Supply originalFile for read-only documents whose bytes must survive export: native export can remove encryption and invalidates signatures. */
export function ExportAPIBridge({
  disabled = false,
  originalFile,
  protect,
}: {
  disabled?: boolean;
  originalFile?: Blob;
  protect?: (bytes: ArrayBuffer) => Promise<ArrayBuffer>;
}) {
  const { provides: exportApi } = useExportCapability();
  const { registerBridge } = useViewer();
  const documentReady = useDocumentReady();

  useLayoutEffect(() => {
    if (documentReady && !disabled && (originalFile || exportApi)) {
      registerBridge("export", {
        state: { canExport: true },
        api: exportBridgeApi(exportApi, originalFile, protect),
      });
    }

    return () => {
      registerBridge("export", null);
    };
  }, [
    exportApi,
    documentReady,
    registerBridge,
    disabled,
    originalFile,
    protect,
  ]);

  return null;
}
