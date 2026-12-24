import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactElement,
} from "react";
import { RedactionSaveWarningModal } from "@editor/components/viewer/RedactionSaveWarningModal";

/** Rejects a save the user backed out of, so callers stop without reporting a failure. */
export class RedactionSaveCancelledError extends Error {
  constructor() {
    super("Redaction save cancelled");
  }
}

export interface ConfirmRedactionSave {
  /** Opens the warning; rejects with {@link RedactionSaveCancelledError} when the
   *  user cancels or the viewer unmounts first. One request at a time. */
  confirmRedactionSave: () => Promise<void>;
  /** Must be rendered for the request to ever settle. */
  redactionSaveWarning: ReactElement;
}

export function useConfirmRedactionSave(): ConfirmRedactionSave {
  const [opened, setOpened] = useState(false);
  const settleRef = useRef<((confirmed: boolean) => void) | null>(null);

  const settle = useCallback((confirmed: boolean) => {
    settleRef.current?.(confirmed);
    settleRef.current = null;
    setOpened(false);
  }, []);

  useEffect(
    () => () => {
      settleRef.current?.(false);
      settleRef.current = null;
    },
    [],
  );

  const confirmRedactionSave = useCallback(
    () =>
      new Promise<void>((resolve, reject) => {
        settleRef.current = (confirmed) =>
          confirmed ? resolve() : reject(new RedactionSaveCancelledError());
        setOpened(true);
      }),
    [],
  );

  return {
    confirmRedactionSave,
    redactionSaveWarning: (
      <RedactionSaveWarningModal
        opened={opened}
        onConfirm={() => settle(true)}
        onCancel={() => settle(false)}
      />
    ),
  };
}
