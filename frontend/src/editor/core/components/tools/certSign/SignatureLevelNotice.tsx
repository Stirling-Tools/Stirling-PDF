import { useTranslation } from "react-i18next";
import { Banner } from "@editor/ui/Banner";
import { Icon } from "@editor/ui/Icon";
import type { SignatureLevelResult } from "@editor/hooks/tools/certSign/signatureLevelResults";
import { useSignatureLevelText } from "@editor/hooks/tools/certSign/useSignatureLevelText";
import {
  PADES_LEVELS,
  type PadesLevel,
} from "@editor/hooks/tools/certSign/useCertSignParameters";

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
  const { levelLabels } = useSignatureLevelText();
  // A plain signature with nothing asked beyond it has nothing to report.
  if (!automatic && results.every((result) => result.level === "B-B")) {
    return null;
  }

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
    .sort((a, b) => PADES_LEVELS.indexOf(a) - PADES_LEVELS.indexOf(b))[0];
  const reached =
    levels.size === 1
      ? t("certSign.standard.result.reached", {
          level: levelLabels[lowest],
          defaultValue: "Signed at {{level}}.",
        })
      : t("certSign.standard.result.reachedPerFile", {
          files: results
            .map((result) => `${result.fileName}: ${levelLabels[result.level]}`)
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
