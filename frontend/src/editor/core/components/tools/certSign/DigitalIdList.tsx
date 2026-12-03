import { useState, type ReactElement } from "react";
import {
  Alert,
  Anchor,
  Group,
  Radio,
  ScrollArea,
  Skeleton,
  Stack,
  Text,
  Tooltip,
  VisuallyHidden,
} from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { Icon } from "@editor/ui/Icon";
import { HardwareCertificateInfo } from "@editor/services/hardwareSigningService";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";
import "@editor/components/shared/signatureFields/SignatureChoiceCard.css";
import "@editor/components/tools/certSign/DigitalIdList.css";

interface DigitalIdListProps {
  certs: HardwareCertificateInfo[];
  selectedAlias?: string;
  onSelect: (alias: string) => void;
  loading: boolean;
  disabled: boolean;
  onRefresh?: () => void;
}

const SCROLL_AFTER = 4;
const SERIAL_SUFFIX_LENGTH = 8;
const DETAILS_DELAY_MS = 800;

const isGuidish = (s?: string | null) =>
  !s ||
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    s.trim(),
  );

// ICP-Brasil names end in ":" plus the holder's CPF (11 digits) or CNPJ (14); keep the tax ID off screen.
const withoutTaxId = (name: string) => name.replace(/:(\d{11}|\d{14})$/, "");

// A GUID-only subject (Microsoft device certs) is unreadable; the Windows friendly name beats it.
export const digitalIdName = (cert: HardwareCertificateInfo): string => {
  if (cert.subjectCommonName && !isGuidish(cert.subjectCommonName)) {
    return withoutTaxId(cert.subjectCommonName);
  }
  if (cert.alias && !isGuidish(cert.alias)) {
    return withoutTaxId(cert.alias);
  }
  return cert.subjectCommonName || cert.alias;
};

export const isUsableDigitalId = (cert: HardwareCertificateInfo) =>
  !cert.expired && !cert.notYetValid;

// A PIV, CAC or eID card's login cert shares the signing cert's name; offer it only if nothing else can sign.
export const shownDigitalIds = (certs: HardwareCertificateInfo[]) =>
  certs.some((c) => !c.loginOnly && isUsableDigitalId(c))
    ? certs.filter((c) => !c.loginOnly)
    : certs;

const sameIdentity = (a: HardwareCertificateInfo, b: HardwareCertificateInfo) =>
  digitalIdName(a) === digitalIdName(b) &&
  a.issuerCommonName === b.issuerCommonName &&
  a.notAfter === b.notAfter;

interface DetailPart {
  text: string;
  warn?: boolean;
}

const EXPIRES_SOON_MS = 30 * 24 * 60 * 60 * 1000;

const expiresSoon = (iso: string) => {
  const ms = new Date(iso).getTime() - Date.now();
  return !Number.isNaN(ms) && ms < EXPIRES_SOON_MS;
};

const shownIssuer = (cert: HardwareCertificateInfo) =>
  cert.issuerCommonName &&
  cert.issuerCommonName !== cert.subjectCommonName &&
  cert.issuerCommonName !== digitalIdName(cert)
    ? cert.issuerCommonName
    : undefined;

const useDigitalIdDetails = () => {
  const { t, i18n } = useTranslation();
  const formatDate = (iso?: string) => {
    if (!iso) return "";
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return iso;
    return new Intl.DateTimeFormat(i18n.language, {
      dateStyle: "short",
    }).format(date);
  };

  return (
    cert: HardwareCertificateInfo,
    siblings: HardwareCertificateInfo[] = [],
  ): DetailPart[] => {
    const parts: DetailPart[] = [];
    const issuer = shownIssuer(cert);
    const date = formatDate(
      cert.expired
        ? cert.notAfter
        : cert.notYetValid
          ? cert.notBefore
          : cert.notAfter,
    );
    // The expiry only earns space when it warns, stands in for a missing issuer, or tells twins apart.
    const twin = siblings.some(
      (o) =>
        o !== cert &&
        digitalIdName(o) === digitalIdName(cert) &&
        shownIssuer(o) === issuer,
    );
    if (cert.expired) {
      parts.push({
        text: t("certSign.hardware.expiredOn", "Expired {{date}}", { date }),
      });
    } else if (cert.notYetValid) {
      parts.push({
        text: t("certSign.hardware.validFrom", "Valid from {{date}}", {
          date,
        }),
      });
    } else if (cert.notAfter && expiresSoon(cert.notAfter)) {
      parts.push({
        text: t("certSign.hardware.expiresSoon", "Expires soon {{date}}", {
          date,
        }),
        warn: true,
      });
    } else if (cert.notAfter && (!issuer || twin)) {
      parts.push({
        text: t("certSign.hardware.expiresOn", "Expires {{date}}", { date }),
      });
    }
    if (
      cert.serialNumber &&
      siblings.some((o) => o !== cert && sameIdentity(o, cert))
    ) {
      parts.push({
        text: t("certSign.hardware.serial", "Serial …{{serial}}", {
          serial: cert.serialNumber.slice(-SERIAL_SUFFIX_LENGTH),
        }),
      });
    }
    if (issuer) {
      parts.push({ text: issuer });
    }
    return parts;
  };
};

// Full detail lines for the hover tooltip and the card's screen reader description.
const useDigitalIdFullDetails = () => {
  const { t, i18n } = useTranslation();
  const longDate = (iso: string) => {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return iso;
    return new Intl.DateTimeFormat(i18n.language, { dateStyle: "long" }).format(
      date,
    );
  };

  return (cert: HardwareCertificateInfo) => {
    const lines: string[] = [];
    const issuer = shownIssuer(cert);
    if (issuer) {
      lines.push(
        t("certSign.hardware.issuedBy", "Issued by {{issuer}}", { issuer }),
      );
    }
    if (cert.expired && cert.notAfter) {
      lines.push(
        t("certSign.hardware.expiredOn", "Expired {{date}}", {
          date: longDate(cert.notAfter),
        }),
      );
    } else if (cert.notYetValid && cert.notBefore) {
      lines.push(
        t("certSign.hardware.validFrom", "Valid from {{date}}", {
          date: longDate(cert.notBefore),
        }),
      );
    } else if (cert.notAfter) {
      lines.push(
        t("certSign.hardware.expiresOn", "Expires {{date}}", {
          date: longDate(cert.notAfter),
        }),
      );
    }
    if (cert.onToken != null) {
      lines.push(locationLabel(t, cert.onToken));
    }
    return lines;
  };
};

const DigitalIdTooltip = ({
  cert,
  lines,
}: {
  cert: HardwareCertificateInfo;
  lines: string[];
}) => (
  <Stack gap={0}>
    <Text size="sm" fw={500}>
      {digitalIdName(cert)}
    </Text>
    {lines.map((line) => (
      <Text key={line} size="sm">
        {line}
      </Text>
    ))}
  </Stack>
);

const locationLabel = (t: TFunction, onToken: boolean) =>
  onToken
    ? t("certSign.hardware.onToken", "On a security key or smart card")
    : t("certSign.hardware.onDevice", "Stored on this device");

const DigitalIdLocation = ({ cert }: { cert: HardwareCertificateInfo }) => {
  const { t } = useTranslation();
  if (cert.onToken == null) return null;
  return (
    <span className="digital-id-location">
      <Icon
        name={cert.onToken ? "usb" : "laptop"}
        size={12}
        title={locationLabel(t, cert.onToken)}
      />
    </span>
  );
};

const DigitalIdDetails = ({
  cert,
  parts,
}: {
  cert: HardwareCertificateInfo;
  parts: DetailPart[];
}) => (
  <Text size="xs" c="dimmed" truncate="end">
    <DigitalIdLocation cert={cert} />
    {parts.map((part, i) => (
      <span key={i} className={part.warn ? "digital-id-warn" : undefined}>
        {i > 0 && " · "}
        {part.text}
      </span>
    ))}
  </Text>
);

/** A read-only card for one digital ID, styled like the entries of the list. */
export const DigitalIdSummary = ({
  cert,
}: {
  cert: HardwareCertificateInfo;
}) => {
  const describe = useDigitalIdDetails();
  return (
    <div className="signature-choice-card">
      <Stack gap={0} className={privateContentClassName}>
        <Text className="signature-choice-card-name">
          {digitalIdName(cert)}
        </Text>
        <DigitalIdDetails cert={cert} parts={describe(cert)} />
      </Stack>
    </div>
  );
};

const DigitalIdList = ({
  certs,
  selectedAlias,
  onSelect,
  loading,
  disabled,
  onRefresh,
}: DigitalIdListProps) => {
  const { t } = useTranslation();
  const describe = useDigitalIdDetails();
  const fullDetails = useDigitalIdFullDetails();
  const [showUnusable, setShowUnusable] = useState(false);

  const shown = shownDigitalIds(certs);
  const sorted = [...shown].sort(
    (a, b) =>
      Number(isGuidish(a.subjectCommonName) && isGuidish(a.alias)) -
        Number(isGuidish(b.subjectCommonName) && isGuidish(b.alias)) ||
      digitalIdName(a).localeCompare(digitalIdName(b)),
  );
  const usable = sorted.filter(isUsableDigitalId);
  const unusable = sorted.filter((c) => !isUsableDigitalId(c));
  const allUnusable = usable.length === 0 && unusable.length > 0;

  const details = (cert: HardwareCertificateInfo) => describe(cert, shown);

  const describedBy = (cert: HardwareCertificateInfo) =>
    `digital-id-details-${encodeURIComponent(cert.alias)}`;

  // Keyboard and touch users never see the tooltip, so the same lines are the card's description.
  const cardBody = (cert: HardwareCertificateInfo) => (
    <Stack gap={0} className={privateContentClassName}>
      <Text className="signature-choice-card-name">{digitalIdName(cert)}</Text>
      <DigitalIdDetails cert={cert} parts={details(cert)} />
      <VisuallyHidden id={describedBy(cert)}>
        {fullDetails(cert).join(". ")}
      </VisuallyHidden>
    </Stack>
  );

  // Opens only after a pause on hover, never on click or focus, so picking a card stays quiet.
  const withDetails = (cert: HardwareCertificateInfo, child: ReactElement) => (
    <Tooltip
      key={cert.alias}
      label={<DigitalIdTooltip cert={cert} lines={fullDetails(cert)} />}
      position="right"
      offset={12}
      withArrow
      openDelay={DETAILS_DELAY_MS}
      events={{ hover: true, focus: false, touch: false }}
      multiline
      w={260}
      classNames={{ tooltip: privateContentClassName }}
    >
      {child}
    </Tooltip>
  );

  const card = (cert: HardwareCertificateInfo) =>
    withDetails(
      cert,
      <Radio.Card
        value={cert.alias}
        className="signature-choice-card"
        disabled={disabled}
        aria-describedby={describedBy(cert)}
      >
        {cardBody(cert)}
      </Radio.Card>,
    );

  // Not radios: Mantine's arrow keys step onto disabled cards in the group and stop there.
  const blockedCard = (cert: HardwareCertificateInfo) =>
    withDetails(
      cert,
      <div
        className="signature-choice-card"
        data-disabled
        aria-describedby={describedBy(cert)}
      >
        {cardBody(cert)}
      </div>,
    );

  const shownUnusable = allUnusable || showUnusable ? unusable : [];
  const visibleCount = usable.length + shownUnusable.length;

  const list =
    loading && certs.length === 0 ? (
      <Stack gap={4}>
        <Skeleton height={46} radius="sm" />
        <Skeleton height={46} radius="sm" />
      </Stack>
    ) : certs.length === 0 ? (
      <Text size="sm" c="dimmed">
        {t(
          "certSign.hardware.noCerts",
          "No digital IDs found. Check your card is inserted, then refresh.",
        )}
      </Text>
    ) : (
      <ScrollArea.Autosize
        mah={visibleCount > SCROLL_AFTER ? 230 : undefined}
        offsetScrollbars="y"
        scrollbars="y"
        scrollbarSize={6}
        className="digital-id-scroll"
        classNames={{ content: "digital-id-scroll-content" }}
      >
        <Stack gap={4}>
          {usable.length > 0 && (
            <Radio.Group
              value={selectedAlias ?? null}
              onChange={onSelect}
              aria-label={t("certSign.hardware.digitalId", "Digital ID")}
            >
              <Stack gap={4}>{usable.map(card)}</Stack>
            </Radio.Group>
          )}
          {shownUnusable.map(blockedCard)}
        </Stack>
      </ScrollArea.Autosize>
    );

  return (
    <Stack gap={6}>
      <Group justify="space-between" wrap="nowrap" gap="xs">
        <Text size="sm" fw={500}>
          {t("certSign.hardware.digitalId", "Digital ID")}
        </Text>
        {onRefresh && (
          <ActionIcon
            variant="quiet"
            size="sm"
            aria-label={t("certSign.hardware.refreshList", "Refresh list")}
            title={t("certSign.hardware.refreshList", "Refresh list")}
            onClick={onRefresh}
            loading={loading}
            disabled={disabled}
          >
            <Icon name="refresh-cw" size={14} />
          </ActionIcon>
        )}
      </Group>
      {allUnusable && (
        <Alert color="yellow" variant="light">
          {t(
            "certSign.hardware.allExpired",
            "None of the digital IDs here can sign today.",
          )}
        </Alert>
      )}
      {list}
      {!allUnusable && unusable.length > 0 && (
        <Anchor
          component="button"
          type="button"
          size="xs"
          c="dimmed"
          underline="always"
          className="digital-id-link"
          style={{ alignSelf: "flex-start" }}
          onClick={() => setShowUnusable((v) => !v)}
        >
          {showUnusable
            ? t("certSign.hardware.hideExpired", "Hide expired")
            : t("certSign.hardware.showExpired", "Show {{count}} expired", {
                count: unusable.length,
              })}
        </Anchor>
      )}
    </Stack>
  );
};

export default DigitalIdList;
