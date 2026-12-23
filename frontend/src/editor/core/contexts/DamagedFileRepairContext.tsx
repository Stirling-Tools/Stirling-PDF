import {
  Suspense,
  createContext,
  lazy,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { useFileSelectors } from "@editor/contexts/file/fileHooks";
import { useToolWorkflowData } from "@editor/contexts/ToolWorkflowContext";
import { alert } from "@editor/components/toast";
import type { FileId } from "@editor/types/file";
import type { StirlingFile } from "@editor/types/fileContext";

const LazyDamagedFileRepairRunner = lazy(
  () => import("@editor/contexts/DamagedFileRepairRunner"),
);

export interface DamagedFileRepair {
  /** Repairs the file in place: the output replaces it as a new version. */
  repair: (fileId: FileId) => void;
  /** The file being repaired; one runs at a time. */
  repairingFileId: FileId | null;
}

const DamagedFileRepairContext = createContext<DamagedFileRepair | undefined>(
  undefined,
);

/**
 * One Repair runner for every damaged-file action. Mounted once because the operation hook
 * subscribes to the whole file list, which would re-render every card that held its own.
 */
export function DamagedFileRepairProvider({
  children,
}: {
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const selectors = useFileSelectors();
  const selectorsRef = useRef(selectors);
  selectorsRef.current = selectors;
  const { toolAvailability } = useToolWorkflowData();
  const repairingRef = useRef(false);
  const [repairing, setRepairing] = useState<{
    id: FileId;
    name: string;
    file: StirlingFile;
  } | null>(null);

  const repair = useCallback((fileId: FileId) => {
    if (repairingRef.current) return;
    const file = selectorsRef.current.getFile(fileId);
    if (!file) return;
    repairingRef.current = true;
    setRepairing({ id: fileId, name: file.name, file });
  }, []);

  const handleDone = useCallback(
    ({
      outputFileIds,
      errorMessage,
    }: {
      outputFileIds: readonly string[];
      errorMessage: string | null;
    }) => {
      repairingRef.current = false;
      const finished = repairing;
      setRepairing(null);
      if (!finished) return;
      if (outputFileIds.length) {
        alert({
          alertType: "success",
          title: t("damagedPdf.repaired", "Repaired {{name}}", {
            name: finished.name,
          }),
          privateTitle: true,
          expandable: false,
          durationMs: 3000,
        });
      } else {
        alert({
          alertType: "error",
          title: t("damagedPdf.repairFailed", "Couldn't repair {{name}}", {
            name: finished.name,
          }),
          privateTitle: true,
          body: errorMessage ?? undefined,
          privateBody: true,
          expandable: false,
          durationMs: 6000,
        });
      }
    },
    [repairing, t],
  );

  const available = toolAvailability.repair?.available !== false;
  const value = useMemo(
    () =>
      available
        ? { repair, repairingFileId: repairing?.id ?? null }
        : undefined,
    [available, repair, repairing?.id],
  );

  return (
    <DamagedFileRepairContext.Provider value={value}>
      {children}
      {repairing && (
        <Suspense fallback={null}>
          <LazyDamagedFileRepairRunner
            file={repairing.file}
            onDone={handleDone}
          />
        </Suspense>
      )}
    </DamagedFileRepairContext.Provider>
  );
}

/** Undefined when the server has Repair disabled, so callers hide the action. */
export function useDamagedFileRepair(): DamagedFileRepair | undefined {
  return useContext(DamagedFileRepairContext);
}
