import { useTranslation } from "react-i18next";
import { Icon } from "@editor/ui/Icon";
import { useGroupSigningEnabled } from "@editor/hooks/useGroupSigningEnabled";
import { useSigningSessions } from "@editor/hooks/signing/useSigningSessions";
import { useOpenSigning } from "@editor/hooks/signing/useOpenSigning";
import styles from "@editor/components/shared/signing/SharedSigningLauncher.module.css";

/**
 * A way out of the Sign tool to shared signing, under its main action. Reads as
 * a link rather than a setting because it leaves for another flow. Renders
 * nothing unless group signing is enabled on the server.
 */
export default function SharedSigningLauncher() {
  const { t } = useTranslation();
  const groupSigningEnabled = useGroupSigningEnabled();
  const openSigning = useOpenSigning();

  // Surfaces the count of sign requests awaiting this user's action.
  const { signRequests } = useSigningSessions({
    enabled: groupSigningEnabled,
  });
  const pendingCount = signRequests.filter(
    (req) =>
      !req.finalized &&
      req.myStatus !== "SIGNED" &&
      req.myStatus !== "DECLINED",
  ).length;

  if (!groupSigningEnabled) return null;

  return (
    <button
      type="button"
      className={`${styles.option} ${styles.link}`}
      onClick={() => openSigning("create")}
      data-testid="ask-others-to-sign"
    >
      <span className={styles.row}>
        <Icon name="users-plus" size={18} className={styles.icon} />
        <span className={styles.text}>
          <span className={styles.title}>
            {t("sign.more.request", "Ask others to sign")}
          </span>
          <span className={styles.description}>
            {t(
              "sign.more.requestDesc",
              "Send this document to people to sign instead of signing it yourself.",
            )}
          </span>
        </span>
        <span className={styles.trailing}>
          {pendingCount > 0 && (
            <span
              className={styles.badge}
              aria-label={t(
                "sign.more.pending",
                "{{count}} requests waiting for you",
                { count: pendingCount },
              )}
            >
              {pendingCount}
            </span>
          )}
          <Icon name="chevron-right" size={16} />
        </span>
      </span>
    </button>
  );
}
