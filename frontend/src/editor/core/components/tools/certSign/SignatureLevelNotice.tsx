import { useTranslation } from "react-i18next";
import { Banner } from "@editor/ui/Banner";
import { Icon } from "@editor/ui/Icon";
import type { SignatureLevelResult } from "@editor/hooks/tools/certSign/signatureLevelResults";
import type { PadesLevel } from "@editor/hooks/tools/certSign/useCertSignParameters";

interface SignatureLevelNoticeProps {
  results: SignatureLevelResult[];
  /** Whether the run asked for the automatic level, so a lower result is a fallback to explain. */
  automatic: boolean;
}

export function SignatureLevelNotice({
  results,
  automatic,
}: SignatureLevelNoticeProps) {
  const { t } = useTranslation();
  if (results.length === 0) return null;

  const levelNames: Record<PadesLevel, string> = {
    "B-B": t("certSign.standard.level.basic", "Basic (B-B)"),
    "B-T": t("certSign.standard.level.timestamped", "Timestamped (B-T)"),
    "B-LT": t("certSign.standard.level.longTerm", "Long-term (B-LT)"),
    "B-LTA": t("certSign.standard.level.archive", "Long-term archive (B-LTA)"),
  };
  const fallbackReasons: Partial<Record<PadesLevel, string>> = {
    "B-B": t(
      "certSign.standard.result.noTimestamp",
      "The timestamp server couldn't be reached, so the signature has no trusted signing time.",
    ),
    "B-T": t(
      "certSign.standard.result.noLongTerm",
      "The certificate's CA publishes no revocation data this server could reach, so the signature can't be checked offline after the certificate expires.",
    ),
  };

  const levels = new Set(results.map((result) => result.level));
  const lowest = results
    .map((result) => result.level)
    .sort((a, b) => levelOrder(a) - levelOrder(b))[0];
  const reached =
    levels.size === 1
      ? t("certSign.standard.result.reached", {
          level: levelNames[lowest],
          defaultValue: "Signed at {{level}}.",
        })
      : t("certSign.standard.result.reachedPerFile", {
          files: results
            .map((result) => `${result.fileName}: ${levelNames[result.level]}`)
            .join(", "),
          defaultValue: "Signed at {{files}}.",
        });
  const reason = automatic ? fallbackReasons[lowest] : undefined;

  return (
    <Banner
      tone={reason ? "warning" : "info"}
      icon={<Icon name={reason ? "triangle-alert" : "shield-check"} />}
      description={reason ? `${reached} ${reason}` : reached}
    />
  );
}

function levelOrder(level: PadesLevel): number {
  return ["B-B", "B-T", "B-LT", "B-LTA"].indexOf(level);
}
