import { useTranslation } from "react-i18next";
import { PrivateContent } from "@editor/components/shared/PrivateContent";
import styles from "@editor/components/tools/sign/wallet/PlacementStatus.module.css";

interface PlacementStatusProps {
  placing: string | null;
  onStop: () => void;
  /** Places the signature in hand again; without it the idle line asks for a pick. */
  onPlace?: () => void;
}

/** One line under the picker: what a click on the page does, and how to stop. */
export function PlacementStatus({
  placing,
  onStop,
  onPlace,
}: PlacementStatusProps) {
  const { t } = useTranslation();

  return (
    <p
      className={styles.status}
      data-testid="placement-status"
      aria-live="polite"
    >
      {placing ? (
        <>
          <PrivateContent className={styles.text}>
            {t(
              "sign.wallet.status.placing",
              "Click the page to place {{name}}.",
              { name: placing },
            )}
          </PrivateContent>
          <button type="button" className={styles.key} onClick={onStop}>
            <kbd className={styles.kbd}>Esc</kbd>
            {t("sign.wallet.status.toStop", "to stop")}
          </button>
        </>
      ) : (
        <>
          <span className={styles.text}>
            {onPlace
              ? t("sign.wallet.status.editing", "Click a signature to edit it")
              : t("sign.wallet.status.idle", "Pick a signature to place it")}
          </span>
          {onPlace && (
            <button
              type="button"
              className={`${styles.key} ${styles.action}`}
              onClick={onPlace}
            >
              {t("sign.wallet.status.place", "Place")}
            </button>
          )}
        </>
      )}
    </p>
  );
}
