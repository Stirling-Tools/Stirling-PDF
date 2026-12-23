import { Select, Stack, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { useAppConfig } from "@editor/contexts/AppConfigContext";
import { infoLabelProps } from "@editor/components/tools/shared/infoLabel";
import { FALLBACK_TSA_PRESETS } from "@editor/hooks/tools/timestampPdf/useTimestampPdfParameters";
import {
  normaliseSignatureLevel,
  PADES_LEVELS,
  SIGNATURE_LEVELS,
  type CertificationLevel,
  type CertSignParameters,
  type PadesLevel,
  type SignatureLevel,
} from "@editor/hooks/tools/certSign/useCertSignParameters";

interface SignatureStandardSettingsProps {
  parameters: CertSignParameters;
  onParameterChange: <K extends keyof CertSignParameters>(
    key: K,
    value: CertSignParameters[K],
  ) => void;
  disabled?: boolean;
  /** A selected PDF already has a signature, so it can only be countersigned. */
  alreadySigned?: boolean;
}

// Least to most strict, so "Allow no changes" is not one slip below the default.
const CERTIFICATION_ORDER: readonly CertificationLevel[] = [0, 3, 2, 1];

function rank(level: PadesLevel): number {
  return PADES_LEVELS.indexOf(level);
}

export function SignatureStandardSettings({
  parameters,
  onParameterChange,
  disabled = false,
  alreadySigned = false,
}: SignatureStandardSettingsProps) {
  const { t } = useTranslation();
  const { config } = useAppConfig();

  const serverDefault =
    normaliseSignatureLevel(config?.signingDefaultLevel) ?? "AUTO";
  const minimum = normaliseSignatureLevel(config?.signingMinimumLevel);
  const minimumRank = minimum && minimum !== "AUTO" ? rank(minimum) : 0;
  const level = parameters.signatureLevel ?? serverDefault;

  const levelLabels: Record<SignatureLevel, string> = {
    AUTO: t("certSign.standard.level.automatic", "Automatic (recommended)"),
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
  const certificationLabels: Record<CertificationLevel, string> = {
    0: t("certSign.standard.certify.none", "Don't lock (normal signature)"),
    1: t("certSign.standard.certify.noChanges", "Allow no changes"),
    2: t(
      "certSign.standard.certify.forms",
      "Allow form filling and signatures",
    ),
    3: t(
      "certSign.standard.certify.annotations",
      "Allow comments, form filling and signatures",
    ),
  };
  const certificationDescriptions: Record<CertificationLevel, string> = {
    0: t(
      "certSign.standard.certifyHelp.none",
      "A standard digital signature. Others can still sign, and viewers flag changes to what you signed.",
    ),
    1: t(
      "certSign.standard.certifyHelp.noChanges",
      "Shows as certified by you. Any later change, even another signature, shows as tampering. Use this for final versions.",
    ),
    2: t(
      "certSign.standard.certifyHelp.forms",
      "Shows as certified by you. Others can fill in forms and sign. Comments or edits show as tampering.",
    ),
    3: t(
      "certSign.standard.certifyHelp.annotations",
      "Shows as certified by you. Others can comment, fill in forms and sign. Any other change shows as tampering.",
    ),
  };
  const certification = alreadySigned ? 0 : parameters.certificationLevel;

  const presets = config?.timestampTsaPresets ?? FALLBACK_TSA_PRESETS;
  const presetUrls = new Set(presets.map((preset) => preset.url));
  const tsaOptions = [
    ...presets.map((preset) => ({ value: preset.url, label: preset.label })),
    ...(config?.timestampCustomTsaUrls ?? [])
      .filter((url) => !presetUrls.has(url))
      .map((url) => ({ value: url, label: url })),
  ];
  const tsaUrl =
    parameters.tsaUrl ?? config?.timestampDefaultTsaUrl ?? presets[0].url;

  return (
    <Stack gap="md">
      <Stack gap={4}>
        <Select
          label={t("certSign.standard.levelLabel", "PAdES signature level")}
          data={SIGNATURE_LEVELS.map((option) => ({
            value: option,
            label: levelLabels[option],
            disabled: option !== "AUTO" && rank(option) < minimumRank,
          }))}
          value={level}
          onChange={(value) => {
            const chosen = normaliseSignatureLevel(value);
            if (chosen) onParameterChange("signatureLevel", chosen);
          }}
          allowDeselect={false}
          disabled={disabled}
        />
        <Text size="xs" c="dimmed">
          {levelDescriptions[level]}
        </Text>
      </Stack>
      {level !== "B-B" && (
        <Select
          {...infoLabelProps(
            t("timestampPdf.options.tsaUrl.label", "Timestamp server"),
            t(
              "certSign.standard.tsaNote",
              "Only a hash of the signature is sent to the timestamp server, never the document.",
            ),
          )}
          data={tsaOptions}
          value={tsaUrl}
          onChange={(value) => onParameterChange("tsaUrl", value ?? undefined)}
          allowDeselect={false}
          disabled={disabled}
        />
      )}
      <Stack gap={4}>
        <Select
          {...infoLabelProps(
            t("certSign.standard.certifyLabel", "Lock after signing"),
            t(
              "certSign.standard.certifyNote",
              "Locking marks you as the document's author. PDF viewers then warn readers if anything changes that you didn't allow. Only the first signature can lock a PDF.",
            ),
          )}
          data={CERTIFICATION_ORDER.map((option) => ({
            value: String(option),
            label: certificationLabels[option],
          }))}
          value={String(certification)}
          onChange={(value) =>
            onParameterChange(
              "certificationLevel",
              CERTIFICATION_ORDER.find((option) => String(option) === value) ??
                0,
            )
          }
          allowDeselect={false}
          disabled={disabled || alreadySigned}
        />
        <Text size="xs" c="dimmed">
          {alreadySigned
            ? t(
                "certSign.standard.certifyAlreadySigned",
                "A selected PDF is already signed, so it can't be locked. You can still add your signature.",
              )
            : certificationDescriptions[certification]}
        </Text>
      </Stack>
    </Stack>
  );
}
