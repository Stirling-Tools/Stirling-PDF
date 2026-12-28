import { useEffect, useState } from "react";

export type FileContent<T> =
  | { status: "loading" }
  | { status: "ready"; data: T }
  | { status: "error"; error: unknown };

/**
 * Reads a file for a viewer, dropping results for a file no longer shown.
 * `read` must be stable (module-level or memoised): a new identity reads again.
 */
export function useFileContent<T>(
  file: File,
  read: (file: File, signal: AbortSignal) => Promise<T>,
): FileContent<T> {
  const [state, setState] = useState<{
    file: File;
    content: FileContent<T>;
  } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const settle = (content: FileContent<T>) => {
      if (!controller.signal.aborted) setState({ file, content });
    };
    settle({ status: "loading" });
    read(file, controller.signal).then(
      (data) => settle({ status: "ready", data }),
      (error: unknown) => settle({ status: "error", error }),
    );
    return () => controller.abort();
  }, [file, read]);

  return state?.file === file ? state.content : { status: "loading" };
}
