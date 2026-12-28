import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { BarButton } from "@editor/components/viewer/ViewerBarControls";

interface CopyTextButtonProps {
  text: string;
  iconOnly?: boolean;
}

export function CopyTextButton({ text, iconOnly }: CopyTextButtonProps) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);

  return (
    <BarButton
      icon={copied ? "check" : "copy"}
      label={
        copied ? t("viewer.nonPdf.copied", "Copied") : t("common.copy", "Copy")
      }
      iconOnly={iconOnly}
      onClick={() => {
        // Rejected without clipboard permission or a secure context.
        navigator.clipboard?.writeText(text).then(
          () => setCopied(true),
          () => undefined,
        );
      }}
    />
  );
}
