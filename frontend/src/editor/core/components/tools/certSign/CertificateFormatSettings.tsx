import { useTranslation } from "react-i18next";
import { Icon, type IconName } from "@editor/ui/Icon";
import { useAppConfig } from "@editor/contexts/AppConfigContext";
import { CertSignParameters } from "@editor/hooks/tools/certSign/useCertSignParameters";
import "@editor/components/tools/certSign/CertificateFormatSettings.css";

interface CertificateFormatSettingsProps {
  parameters: CertSignParameters;
  onParameterChange: <K extends keyof CertSignParameters>(
    key: K,
    value: CertSignParameters[K],
  ) => void;
  disabled?: boolean;
}

type CertType = CertSignParameters["certType"];

interface FormatOption {
  certType: CertType;
  label: string;
  icon: IconName;
  /** Also selected when the parameters hold one of these types. */
  aliases?: CertType[];
  extensions?: string;
  /** Held on this machine, so only the desktop app can reach it. */
  device?: boolean;
}

const CertificateFormatSettings = ({
  parameters,
  onParameterChange,
  disabled = false,
}: CertificateFormatSettingsProps) => {
  const { t } = useTranslation();
  const { config } = useAppConfig();
  const deviceAvailable = config?.hardwareSigningAvailable ?? false;

  const options: FormatOption[] = [
    {
      certType: "PKCS12",
      aliases: ["PFX"],
      label: "PKCS12 / PFX",
      icon: "file-lock",
      extensions: ".p12, .pfx",
    },
    { certType: "JKS", label: "JKS", icon: "file-lock", extensions: ".jks" },
    {
      certType: "PEM",
      label: "PEM",
      icon: "file-lock",
      extensions: ".pem + .crt",
    },
    {
      certType: "WINDOWS_STORE",
      label: t(
        "certSign.certTypeStep.windowsStore",
        "Windows certificate store",
      ),
      icon: "monitor",
      device: true,
    },
    {
      certType: "MACOS_KEYCHAIN",
      label: t("certSign.certTypeStep.macKeychain", "macOS Keychain"),
      icon: "laptop",
      device: true,
    },
    {
      certType: "PKCS11",
      label: t("certSign.certTypeStep.securityKey", "USB security key"),
      icon: "usb",
      device: true,
    },
  ];

  const select = (option: FormatOption) => {
    if (option.device) {
      onParameterChange("signMode", "DEVICE");
      onParameterChange("alias", undefined);
    }
    onParameterChange("certType", option.certType);
  };

  return (
    <div
      className="cert-formats"
      role="group"
      aria-label={t("certSign.certTypeStep.formatLabel", "Format")}
    >
      {options.map((option) => {
        const unavailable = option.device && !deviceAvailable;
        const selected =
          parameters.certType === option.certType ||
          (option.aliases ?? []).includes(parameters.certType);
        return (
          <button
            key={option.certType}
            type="button"
            className="cert-formats__option"
            aria-pressed={selected}
            disabled={disabled || unavailable}
            title={
              unavailable
                ? t(
                    "certSign.certTypeStep.desktopOnly",
                    "Available in the desktop app",
                  )
                : undefined
            }
            onClick={() => select(option)}
          >
            <Icon name={option.icon} size={16} />
            <span>{option.label}</span>
            {(unavailable || option.extensions) && (
              <span className="cert-formats__note">
                {unavailable
                  ? t("certSign.certTypeStep.desktop", "Desktop app")
                  : option.extensions}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
};

export default CertificateFormatSettings;
