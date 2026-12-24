import { useTranslation } from "react-i18next";
import type { SignatureLevel } from "@editor/hooks/tools/certSign/useCertSignParameters";

/** Names and explanations of the signature levels, shared by the signing tool and server settings. */
export function useSignatureLevelText() {
  const { t } = useTranslation();
  const levelLabels: Record<SignatureLevel, string> = {
    AUTO: t("certSign.standard.level.automatic", "Automatic"),
    "B-B": t("certSign.standard.level.basic", "Basic (B-B)"),
    "B-T": t("certSign.standard.level.timestamped", "Timestamped (B-T)"),
    "B-LT": t("certSign.standard.level.longTerm", "Long-term (B-LT)"),
    "B-LTA": t("certSign.standard.level.archive", "Long-term archive (B-LTA)"),
  };
  const levelDescriptions: Record<SignatureLevel, string> = {
    AUTO: t(
      "certSign.standard.levelHelp.automatic",
      "Adds a trusted timestamp and the validation data for offline checks when your certificate and network allow it, and says which level it reached.",
    ),
    "B-B": t(
      "certSign.standard.levelHelp.basic",
      "Valid while the certificate is valid. The signing time comes from the signing clock, not a trusted source.",
    ),
    "B-T": t(
      "certSign.standard.levelHelp.timestamped",
      "A timestamp server proves when you signed. Only a hash of the signature is sent to it.",
    ),
    "B-LT": t(
      "certSign.standard.levelHelp.longTerm",
      "Also embeds the certificate chain and revocation responses, so the signature can be checked offline after the certificate expires. Needs a certificate from a CA that publishes OCSP or CRLs.",
    ),
    "B-LTA": t(
      "certSign.standard.levelHelp.archive",
      "Also seals that validation data with a document timestamp, the level archives and eIDAS long-term preservation ask for.",
    ),
  };
  return { levelLabels, levelDescriptions };
}
