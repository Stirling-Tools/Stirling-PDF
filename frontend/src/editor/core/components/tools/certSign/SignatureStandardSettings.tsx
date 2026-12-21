import { Select, Stack, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { useAppConfig } from "@editor/contexts/AppConfigContext";
import { infoLabelProps } from "@editor/components/tools/shared/infoLabel";
import { FALLBACK_TSA_PRESETS } from "@editor/hooks/tools/timestampPdf/useTimestampPdfParameters";
import type {
  CertificationLevel,
  CertSignParameters,
  PadesLevel,
  SignatureLevel,
} from "@editor/hooks/tools/certSign/useCertSignParameters";

interface SignatureStandardSettingsProps {
  parameters: CertSignParameters;
  onParameterChange: <K extends keyof CertSignParameters>(
    key: K,
    value: CertSignParameters[K],
  ) => void;
  disabled?: boolean;
}

const PADES_LEVELS: readonly PadesLevel[] = ["B-B", "B-T", "B-LT", "B-LTA"];
const LEVELS: readonly SignatureLevel[] = ["AUTO", ...PADES_LEVELS];
const CERTIFICATION_LEVELS: readonly CertificationLevel[] = [0, 1, 2, 3];

function asSignatureLevel(
  value: string | null | undefined,
): SignatureLevel | null {
  const normalised = value?.trim().toUpperCase().replace("_", "-");
  return (LEVELS as readonly string[]).includes(normalised ?? "")
    ? (normalised as SignatureLevel)
    : null;
}

function rank(level: PadesLevel): number {
  return PADES_LEVELS.indexOf(level);
}

const SignatureStandardSettings = ({
  parameters,
  onParameterChange,
  disabled = false,
}: SignatureStandardSettingsProps) => {
  const { t } = useTranslation();
  const { config } = useAppConfig();

  const serverDefault = asSignatureLevel(config?.signingDefaultLevel) ?? "AUTO";
  const minimum = asSignatureLevel(config?.signingMinimumLevel);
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
    0: t("certSign.standard.certify.none", "Don't certify"),
    1: t("certSign.standard.certify.noChanges", "No changes allowed"),
    2: t("certSign.standard.certify.forms", "Allow form filling"),
    3: t("certSign.standard.certify.annotations", "Allow forms and comments"),
  };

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
          data={LEVELS.map((option) => ({
            value: option,
            label: levelLabels[option],
            disabled: option !== "AUTO" && rank(option) < minimumRank,
          }))}
          value={level}
          onChange={(value) => {
            const chosen = asSignatureLevel(value);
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
      <Select
        {...infoLabelProps(
          t("certSign.standard.certifyLabel", "Certification"),
          t(
            "certSign.standard.certifyNote",
            "A certified PDF shows as certified by you, and viewers flag any change you did not allow. Further signatures are always allowed. Only the first signature in a PDF can certify it.",
          ),
        )}
        data={CERTIFICATION_LEVELS.map((option) => ({
          value: String(option),
          label: certificationLabels[option],
        }))}
        value={String(parameters.certificationLevel)}
        onChange={(value) =>
          onParameterChange(
            "certificationLevel",
            CERTIFICATION_LEVELS[Number(value ?? 0)] ?? 0,
          )
        }
        allowDeselect={false}
        disabled={disabled}
      />
    </Stack>
  );
};

export default SignatureStandardSettings;
