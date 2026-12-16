import { useRef } from "react";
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
  /** File types the picker offers; file formats only. */
  accept?: string;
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
      accept: ".p12,.pfx",
    },
    {
      certType: "JKS",
      label: "JKS",
      icon: "file-lock",
      extensions: ".jks",
      accept: ".jks,.keystore",
    },
    {
      certType: "PEM",
      label: "PEM",
      icon: "file-lock",
      extensions: ".pem + .crt",
      accept: ".pem,.der,.key,.crt,.cer",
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

  const fileInput = useRef<HTMLInputElement>(null);
  const pending = useRef<FormatOption | null>(null);

  const select = (option: FormatOption) => {
    if (option.device) {
      onParameterChange("signMode", "DEVICE");
      onParameterChange("alias", undefined);
      onParameterChange("certType", option.certType);
      return;
    }
    pending.current = option;
    const input = fileInput.current;
    if (!input) return;
    input.accept = option.accept ?? "";
    // PEM comes as a private key file and a certificate file, chosen together.
    input.multiple = option.certType === "PEM";
    input.click();
  };

  const receive = (files: File[]) => {
    const option = pending.current;
    if (!option || files.length === 0) return;
    onParameterChange("certType", option.certType);
    onParameterChange("p12File", undefined);
    onParameterChange("jksFile", undefined);
    onParameterChange("privateKeyFile", undefined);
    onParameterChange("certFile", undefined);
    if (option.certType === "PKCS12") onParameterChange("p12File", files[0]);
    else if (option.certType === "JKS") onParameterChange("jksFile", files[0]);
    else {
      const { key, cert } = splitPemFiles(files);
      onParameterChange("privateKeyFile", key);
      onParameterChange("certFile", cert);
    }
  };

  const chosen = [
    parameters.p12File,
    parameters.jksFile,
    parameters.privateKeyFile,
    parameters.certFile,
  ].filter((file): file is File => Boolean(file));
  const pemIncomplete =
    parameters.certType === "PEM" &&
    chosen.length > 0 &&
    !(parameters.privateKeyFile && parameters.certFile);

  return (
    <div className="cert-formats-picker">
      <input
        ref={fileInput}
        type="file"
        hidden
        onChange={(event) => {
          receive(Array.from(event.currentTarget.files ?? []));
          event.currentTarget.value = "";
        }}
      />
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
      {chosen.length > 0 && (
        <p className="cert-formats__file">
          <Icon name="file-text" size={14} />
          {chosen.map((file) => file.name).join(" + ")}
        </p>
      )}
      {pemIncomplete && (
        <p className="cert-formats__note">
          {t(
            "certSign.certTypeStep.pemBoth",
            "Choose the private key and the certificate file together.",
          )}
        </p>
      )}
    </div>
  );
};

/** Tells a PEM private key from its certificate by file name. */
function splitPemFiles(files: File[]): { key?: File; cert?: File } {
  const isKey = (file: File) => /key/i.test(file.name);
  const key = files.find(isKey) ?? (files.length > 1 ? files[0] : undefined);
  const cert = files.find((file) => file !== key);
  return { key, cert };
}

export default CertificateFormatSettings;
