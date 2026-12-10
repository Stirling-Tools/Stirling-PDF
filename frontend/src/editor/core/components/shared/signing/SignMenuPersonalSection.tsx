import { useTranslation } from "react-i18next";
import { Icon, type IconName } from "@editor/ui/Icon";
import type {
  QuickNavEntryId,
  QuickNavToolReasons,
} from "@editor/contexts/QuickNavHostContext";
import type { ToolId } from "@editor/types/toolId";

interface SignToolButtonProps {
  icon: IconName;
  title: string;
  hint: string;
  unavailableReason?: string;
  onClick: () => void;
}

function SignToolButton({
  icon,
  title,
  hint,
  unavailableReason,
  onClick,
}: SignToolButtonProps) {
  return (
    <button
      type="button"
      className="sign-menu__tool"
      disabled={Boolean(unavailableReason)}
      onClick={onClick}
      title={unavailableReason}
    >
      <Icon name={icon} size={20} />
      <strong>{title}</strong>
      <span>{hint}</span>
    </button>
  );
}

interface SignMenuPersonalSectionProps {
  reasons: QuickNavToolReasons;
  hidden: QuickNavEntryId[];
  onSelectTool: (tool: ToolId) => void;
}

export function SignMenuPersonalSection({
  reasons,
  hidden,
  onSelectTool,
}: SignMenuPersonalSectionProps) {
  const { t } = useTranslation();
  const showSign = !hidden.includes("sign");
  const showCertSign = !hidden.includes("certSign");
  const unavailable = [
    ...new Set([reasons.sign, reasons.certSign].filter(Boolean)),
  ];
  if (!showSign && !showCertSign) return null;
  return (
    <section
      className="sign-menu__personal"
      aria-label={t("signWorkspace.personalHeading", "Sign a document")}
    >
      <h2>{t("signWorkspace.personalHeading", "Sign a document")}</h2>
      <div className="sign-menu__tools">
        {showSign && (
          <SignToolButton
            icon="pen-tool"
            title={t("signMenu.personalTitle", "Personal signature")}
            hint={t("signMenu.personalHint", "Draw, type or upload")}
            unavailableReason={reasons.sign}
            onClick={() => onSelectTool("sign")}
          />
        )}
        {showCertSign && (
          <SignToolButton
            icon="shield-check"
            title={t("signMenu.certificateTitle", "Digital signature")}
            hint={t("signMenu.certificateHint", "Use a certificate")}
            unavailableReason={reasons.certSign}
            onClick={() => onSelectTool("certSign")}
          />
        )}
      </div>
      {unavailable.length > 0 && (
        <p className="sign-menu__hint">{unavailable.join(" · ")}</p>
      )}
    </section>
  );
}
