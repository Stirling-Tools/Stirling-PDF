import { lazy, Suspense, useState } from "react";
import { useFilesModalContext } from "@editor/contexts/FilesModalContext";
import { LibraryPickerModal } from "@editor/components/filesPage/LibraryPickerModal";

const LibraryFilePicker = lazy(() =>
  import("@editor/components/filesPage/LibraryFilePicker").then((m) => ({
    default: m.LibraryFilePicker,
  })),
);

interface FileManagerProps {
  selectedTool?: { supportedFormats?: string[] } | null;
}

/** Unmounting discards tentative selections; file ingestion remains owned by FilesModalContext. */
export default function FileManager({ selectedTool }: FileManagerProps) {
  const { isFilesModalOpen, closeFilesModal, supportedFormats } =
    useFilesModalContext();
  const [busy, setBusy] = useState(false);
  const [externalPickerOpen, setExternalPickerOpen] = useState(false);
  return (
    <LibraryPickerModal
      opened={isFilesModalOpen}
      onClose={closeFilesModal}
      busy={busy}
      externalPickerOpen={externalPickerOpen}
    >
      {isFilesModalOpen && (
        <Suspense fallback={null}>
          <LibraryFilePicker
            supportedFormats={
              supportedFormats ?? selectedTool?.supportedFormats
            }
            onBusyChange={setBusy}
            onExternalPickerChange={setExternalPickerOpen}
          />
        </Suspense>
      )}
    </LibraryPickerModal>
  );
}
