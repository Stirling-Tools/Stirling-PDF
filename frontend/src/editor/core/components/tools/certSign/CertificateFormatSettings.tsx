import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@editor/ui/Button";
import { Icon, type IconName } from "@editor/ui/Icon";
import { useAppConfig } from "@editor/contexts/AppConfigContext";
import { CertSignParameters } from "@editor/hooks/tools/certSign/useCertSignParameters";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";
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
type FileKey = "p12File" | "jksFile" | "privateKeyFile" | "certFile";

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

const PICKS: Record<FileKey, string> = {
  p12File: ".p12,.pfx",
  jksFile: ".jks,.keystore",
  privateKeyFile: ".pem,.key,.der",
  certFile: ".pem,.crt,.cer,.der",
};

const FILE_KEYS: FileKey[] = [
  "p12File",
  "jksFile",
  "privateKeyFile",
  "certFile",
];

/**
 * Choosing a format opens the file browser for it. A PEM certificate is two
 * files, so it asks for the private key and then the certificate.
 */
const CertificateFormatSettings = ({
  parameters,
  onParameterChange,
  disabled = false,
}: CertificateFormatSettingsProps) => {
  const { t } = useTranslation();
  const { config } = useAppConfig();
  const deviceAvailable = config?.hardwareSigningAvailable ?? false;
  const fileInput = useRef<HTMLInputElement>(null);
  const target = useRef<{ certType: CertType; key: FileKey } | null>(null);
  const [changing, setChanging] = useState(false);

  const options: FormatOption[] = [
    {
      certType: "PKCS12",
      aliases: ["PFX"],
      label: "PKCS12 / PFX",
      icon: "file-lock",
      extensions: ".p12 .pfx",
    },
    { certType: "JKS", label: "JKS", icon: "file-lock", extensions: ".jks" },
    {
      certType: "PEM",
      label: "PEM",
      icon: "file-lock",
      extensions: t("certSign.certTypeStep.pemFiles", "Key + certificate"),
    },
    {
      certType: "WINDOWS_STORE",
      label: t("certSign.certTypeStep.windowsStore", "Windows store"),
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
      label: t("certSign.certTypeStep.securityKey", "USB key"),
      icon: "usb",
      device: true,
    },
  ];

  const browse = (certType: CertType, key: FileKey) => {
    target.current = { certType, key };
    const input = fileInput.current;
    if (!input) return;
    input.accept = PICKS[key];
    input.click();
  };

  const select = (option: FormatOption) => {
    if (option.device) {
      onParameterChange("signMode", "DEVICE");
      onParameterChange("alias", undefined);
      onParameterChange("certType", option.certType);
      return;
    }
    browse(
      option.certType,
      option.certType === "JKS"
        ? "jksFile"
        : option.certType === "PEM"
          ? "privateKeyFile"
          : "p12File",
    );
  };

  const receive = (file: File | undefined) => {
    const picked = target.current;
    if (!picked || !file) return;
    // A new format starts over; the PEM certificate joins the key already chosen.
    if (picked.key !== "certFile") {
      FILE_KEYS.forEach((key) => onParameterChange(key, undefined));
    }
    onParameterChange("certType", picked.certType);
    onParameterChange(picked.key, file);
    setChanging(false);
  };

  const isPem = parameters.certType === "PEM";
  const chosen = FILE_KEYS.map((key) => parameters[key]).filter(
    (file): file is File => Boolean(file),
  );
  const showTiles = changing || chosen.length === 0;

  const fileRow = (file: File | undefined, label: string, key: FileKey) => (
    <div className="cert-formats__chosen" key={key}>
      <Icon name={file ? "file-lock" : "file-plus"} size={16} />
      <span className="cert-formats__chosen-name">
        {isPem && <small>{label}</small>}
        {file ? (
          <span className={privateContentClassName}>{file.name}</span>
        ) : (
          <span className="cert-formats__chosen-missing">
            {t("certSign.certTypeStep.notChosen", "Not chosen yet")}
          </span>
        )}
      </span>
      <Button
        variant={file ? "tertiary" : "secondary"}
        size="sm"
        disabled={disabled}
        onClick={() => browse(parameters.certType, key)}
      >
        {file
          ? t("certSign.certTypeStep.replace", "Replace")
          : t("certSign.certTypeStep.choose", "Choose file")}
      </Button>
    </div>
  );

  return (
    <div className="cert-formats-picker">
      <input
        ref={fileInput}
        type="file"
        hidden
        onChange={(event) => {
          receive(event.currentTarget.files?.[0]);
          event.currentTarget.value = "";
        }}
      />
      {showTiles ? (
        <div
          className="cert-formats"
          role="group"
          aria-label={t("certSign.certTypeStep.formatLabel", "Format")}
        >
          {options.map((option) => {
            const unavailable = option.device && !deviceAvailable;
            return (
              <button
                key={option.certType}
                type="button"
                className="cert-formats__option"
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
                <span className="cert-formats__label">
                  {option.label}
                  <small>
                    {unavailable
                      ? t("certSign.certTypeStep.desktop", "Desktop app")
                      : option.extensions}
                  </small>
                </span>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="cert-formats__files">
          {isPem ? (
            <>
              {fileRow(
                parameters.privateKeyFile,
                t("certSign.certTypeStep.pemKey", "1. Private key"),
                "privateKeyFile",
              )}
              {fileRow(
                parameters.certFile,
                t("certSign.certTypeStep.pemCert", "2. Certificate"),
                "certFile",
              )}
            </>
          ) : (
            fileRow(
              parameters.p12File ?? parameters.jksFile,
              "",
              parameters.jksFile ? "jksFile" : "p12File",
            )
          )}
          <button
            type="button"
            className="cert-formats__other"
            disabled={disabled}
            onClick={() => setChanging(true)}
          >
            {t("certSign.certTypeStep.otherFormat", "Use a different format")}
          </button>
        </div>
      )}
    </div>
  );
};

export default CertificateFormatSettings;
