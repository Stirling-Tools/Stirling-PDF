import { useEffect, useRef, useState } from "react";

import { useRepairOperation } from "@editor/hooks/tools/repair/useRepairOperation";
import { defaultParameters } from "@editor/hooks/tools/repair/useRepairParameters";
import type { StirlingFile } from "@editor/types/fileContext";

export interface DamagedFileRepairResult {
  outputFileIds: readonly string[];
  errorMessage: string | null;
}

interface DamagedFileRepairRunnerProps {
  file: StirlingFile;
  onDone: (result: DamagedFileRepairResult) => void;
}

/**
 * Runs one repair and reports the hook's final state. Loaded lazily from the
 * tree condition only when a damaged-file action actually runs, so the tool
 * runtime stays out of the app's initial graph.
 */
export default function DamagedFileRepairRunner({
  file,
  onDone,
}: DamagedFileRepairRunnerProps) {
  const operation = useRepairOperation();
  const latest = useRef(operation);
  latest.current = operation;
  const started = useRef(false);
  const reported = useRef(false);
  const [finished, setFinished] = useState(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void latest.current
      .executeOperation(defaultParameters, [file])
      .finally(() => setFinished(true));
  }, [file]);

  useEffect(() => {
    if (!finished || reported.current) return;
    reported.current = true;
    onDone({
      outputFileIds: latest.current.outputFileIds ?? [],
      errorMessage: latest.current.errorMessage ?? null,
    });
    latest.current.resetResults();
  }, [finished, onDone]);

  return null;
}
