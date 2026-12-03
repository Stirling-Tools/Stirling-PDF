import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Icon } from "@editor/ui/Icon";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";
import type { HardwareCertificateInfo } from "@editor/services/hardwareSigningService";
import type { RecentSigner } from "@editor/services/recentSignerStore";
import {
  digitalIdName,
  expiryOf,
  keyIcon,
  keyLocation,
  type KeyHolder,
  type KeyLocation,
} from "@editor/components/tools/certSign/deviceCertificates";
import "@editor/components/tools/certSign/SignerIdentity.css";

/** What a digital ID looks like to its owner: who, issued by whom, held where, valid until. */
export interface SignerIdentity extends KeyHolder {
  name: string;
  issuer?: string;
  notBefore?: string;
  notAfter?: string;
  expired?: boolean;
  notYetValid?: boolean;
  /** Overrides the location line, e.g. the card software that reads a locked key. */
  where?: string;
  /** Starts the detail line, so truncation never hides it: a serial suffix that tells two otherwise identical IDs apart. */
  tag?: string;
}

export const identityFromCert = (
  cert: HardwareCertificateInfo,
): SignerIdentity => ({
  name: digitalIdName(cert),
  issuer:
    cert.issuerCommonName && cert.issuerCommonName !== digitalIdName(cert)
      ? cert.issuerCommonName
      : undefined,
  notBefore: cert.notBefore,
  notAfter: cert.notAfter,
  expired: cert.expired,
  notYetValid: cert.notYetValid,
  source: cert.source,
  onToken: cert.onToken,
  device: cert.device,
});

export const identityFromRecent = (signer: RecentSigner): SignerIdentity => ({
  name: signer.name,
  issuer: signer.issuer !== signer.name ? signer.issuer : undefined,
  notBefore: signer.notBefore,
  notAfter: signer.notAfter,
  source: signer.source,
  onToken: signer.onToken,
  device: signer.device,
});

/** Short "where this key lives" text, or undefined when nothing honest can be said. */
export const useLocationText = () => {
  const { t } = useTranslation();
  return (location: KeyLocation): string | undefined => {
    switch (location.kind) {
      case "labelled":
        return location.label;
      case "smartCardIn":
        return t(
          "certSign.device.where.smartCardIn",
          "Smart card in {{reader}}",
          {
            reader: location.reader,
          },
        );
      case "builtIn":
        return t("certSign.device.where.builtIn", "Built into this computer");
      case "saved":
        return t("certSign.device.where.saved", "Saved on this computer");
      case "securityKey":
        return t("certSign.device.where.securityKey", "Security key");
      case "tokenOrCard":
        return t(
          "certSign.device.where.tokenOrCard",
          "Security key or smart card",
        );
      default:
        return undefined;
    }
  };
};

export type SignerAvatarState = "idle" | "busy" | "waiting";

interface SignerAvatarProps {
  identity: SignerIdentity;
  state?: SignerAvatarState;
  muted?: boolean;
  /** Bumped on each rejected PIN; a new value replays the shake once. */
  shake?: number;
  /** Bumped when the key turns up; a new value plays the settle ring once. */
  settle?: number;
}

export const SignerAvatar = ({
  identity,
  state = "idle",
  muted = false,
  shake = 0,
  settle = 0,
}: SignerAvatarProps) => {
  const locationText = useLocationText();
  const where = identity.where ?? locationText(keyLocation(identity));
  const title = [where, identity.device?.manufacturer]
    .filter(Boolean)
    .join(" · ");
  return (
    <span
      key={shake}
      className="signer-avatar"
      data-state={state}
      data-muted={muted || undefined}
      data-shake={shake > 0 || undefined}
      title={title || undefined}
    >
      <Icon name={keyIcon(identity)} size={16} />
      {settle > 0 && (
        <span key={settle} className="signer-settle" aria-hidden />
      )}
    </span>
  );
};

/**
 * Expired, close to expiry, or quietly valid: the one date that decides whether an ID can sign.
 * Only the first two are coloured, so a list of healthy IDs stays calm.
 */
export const ExpiryNote = ({ identity }: { identity: SignerIdentity }) => {
  const { t, i18n } = useTranslation();
  const expiry = expiryOf({
    notBefore: identity.notBefore ?? "",
    notAfter: identity.notAfter ?? "",
    expired: Boolean(identity.expired),
    notYetValid: Boolean(identity.notYetValid),
  });
  if (!expiry.date) return null;
  const fullDate = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: "medium",
  }).format(expiry.date);
  switch (expiry.state) {
    case "expired":
      return (
        <span
          className="signer-badge"
          data-tone="danger"
          title={t("certSign.signer.expiredOn", "Expired {{date}}", {
            date: fullDate,
          })}
        >
          <Icon name="circle-x" size={11} />
          {t("certSign.signer.expired", "Expired")}
        </span>
      );
    case "notYetValid":
      return (
        <span className="signer-badge" data-tone="danger">
          {t("certSign.signer.validFrom", "Valid from {{date}}", {
            date: fullDate,
          })}
        </span>
      );
    case "soon":
      return (
        <span
          className="signer-badge"
          data-tone="warning"
          title={t("certSign.signer.expiresOn", "Expires {{date}}", {
            date: fullDate,
          })}
        >
          <Icon name="triangle-alert" size={11} />
          {t("certSign.signer.daysLeft", "{{count}} days left", {
            count: expiry.daysLeft ?? 0,
          })}
        </span>
      );
    default:
      return (
        <span
          className="signer-expiry"
          title={t("certSign.signer.expiresOn", "Expires {{date}}", {
            date: fullDate,
          })}
        >
          {new Intl.DateTimeFormat(i18n.language, {
            month: "short",
            year: "numeric",
          }).format(expiry.date)}
        </span>
      );
  }
};

/**
 * The "device · issuer" line that tells same-name IDs apart. `issuerFirst` keeps the issuer
 * visible when the line is cut to one row.
 */
export const useDetailLine = () => {
  const locationText = useLocationText();
  return (identity: SignerIdentity, issuerFirst = false) => {
    const where = identity.where ?? locationText(keyLocation(identity));
    return (
      issuerFirst
        ? [identity.tag, identity.issuer, where]
        : [identity.tag, where, identity.issuer]
    )
      .filter((part): part is string => Boolean(part))
      .join(" · ");
  };
};

interface SignerIdentityRowProps {
  identity: SignerIdentity;
  avatar?: ReactNode;
  /** Replaces the expiry on the first line, e.g. Change on the card. */
  action?: ReactNode;
  /** Replaces the expiry note, e.g. the "Device certificate" badge. */
  badge?: ReactNode;
  /** One detail line, issuer first: in a list the icon already says where the key lives. */
  compact?: boolean;
}

/** Two lines: name and expiry, then where the key lives and who issued it. */
export const SignerIdentityRow = ({
  identity,
  avatar,
  action,
  badge,
  compact = false,
}: SignerIdentityRowProps) => {
  const detail = useDetailLine()(identity, compact);
  const note = badge ?? <ExpiryNote identity={identity} />;
  return (
    <div className="signer-row" data-compact={compact || undefined}>
      {avatar ?? <SignerAvatar identity={identity} />}
      <div className={`signer-text ${privateContentClassName}`}>
        <span className="signer-line">
          <span className="signer-name">{identity.name}</span>
          {action ?? note}
        </span>
        {(detail || action) && (
          <span className="signer-line">
            <span className="signer-detail" title={detail || undefined}>
              {detail}
            </span>
            {action && note}
          </span>
        )}
      </div>
    </div>
  );
};

/** A read-only card for one digital ID, e.g. the server's own certificate. */
export const DigitalIdSummary = ({
  cert,
}: {
  cert: HardwareCertificateInfo;
}) => (
  <div className="signer-summary">
    <SignerIdentityRow identity={identityFromCert(cert)} />
  </div>
);
