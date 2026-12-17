/** What the requester asks a signer for. */
export type SignatureLevel = "drawn" | "certificate" | "both";

/** Signers sign; approvers approve without a signature; copies only receive the result. */
export type RecipientRole = "signer" | "approver" | "copy";

export type FieldKind = "signature" | "initials" | "date" | "name" | "text";

export interface RequestRecipient {
  key: string;
  label: string;
  userId?: number;
  email?: string;
  role: RecipientRole;
  level: SignatureLevel;
  color: string;
}

/** A field the requester placed for one recipient, in page fractions like placed signatures. */
export interface RequestField {
  id: string;
  recipientKey: string;
  kind: FieldKind;
  pageIndex: number;
  x: number;
  y: number;
  width: number;
  height: number;
  /** What a text field asks the signer for. */
  label?: string;
}

export interface RequestOptions {
  message: string;
  reminderDays: number | null;
  expiresInDays: number | null;
  accessCode: boolean;
  consent: boolean;
}

export interface SigningRequirements {
  /** Recipients act one after another, in list order. */
  ordered: boolean;
  recipients: RequestRecipient[];
  fields: RequestField[];
  options: RequestOptions;
}

export const DEFAULT_OPTIONS: RequestOptions = {
  message: "",
  reminderDays: null,
  expiresInDays: null,
  accessCode: false,
  consent: true,
};

export const RECIPIENT_COLORS = [
  "rgb(37, 99, 235)",
  "rgb(217, 119, 6)",
  "rgb(5, 150, 105)",
  "rgb(219, 39, 119)",
  "rgb(124, 58, 237)",
  "rgb(8, 145, 178)",
];

/** Fields a signer places themselves; the rest are filled in for them. */
export const PLACED_KINDS: FieldKind[] = ["signature", "initials"];

/** What one recipient has to do on the request they open. */
export interface MyRequirements {
  role: RecipientRole;
  level: SignatureLevel;
  /** Null lets them sign anywhere. */
  boxes: RequestField[] | null;
  /** Fields filled in for them, such as the date signed. */
  autoFields: RequestField[];
  /** Who still signs before them when the request is in order. */
  waitingFor: string[];
  expired: boolean;
  accessCode: boolean;
  consent: boolean;
  message: string;
}

const ANYWHERE: MyRequirements = {
  role: "signer",
  level: "both",
  boxes: null,
  autoFields: [],
  waitingFor: [],
  expired: false,
  accessCode: false,
  consent: false,
  message: "",
};

/*
 * Requests don't carry these yet, so the requester's choices are kept in this
 * browser by document name, for the signing view to read back.
 */
const STORAGE_KEY = "stirling:sign:requirements-mock";

type LegacyRequirements = {
  level: SignatureLevel;
  boxes: (Omit<RequestField, "recipientKey"> & { kind: FieldKind })[] | null;
};

/** The first shape kept one level and one box list for everyone. */
function migrate(
  stored: SigningRequirements | LegacyRequirements,
): SigningRequirements {
  if ("recipients" in stored) return stored;
  return {
    ordered: false,
    recipients: [
      {
        key: "everyone",
        label: "",
        role: "signer",
        level: stored.level,
        color: RECIPIENT_COLORS[0],
      },
    ],
    fields: (stored.boxes ?? []).map((box) => ({
      ...box,
      recipientKey: "everyone",
    })),
    // That shape predates asking for consent.
    options: { ...DEFAULT_OPTIONS, consent: false },
  };
}

function readAll(): Record<string, SigningRequirements | LegacyRequirements> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
  } catch {
    return {};
  }
}

export function saveSigningRequirements(
  documentName: string,
  requirements: SigningRequirements,
): void {
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({ ...readAll(), [documentName]: requirements }),
  );
}

export function loadSigningRequirements(
  documentName: string,
): SigningRequirements | null {
  const stored = readAll()[documentName];
  return stored ? migrate(stored) : null;
}

/** When the request stops accepting signatures, if the requester set a limit. */
export function expiresAt(
  requirements: SigningRequirements,
  createdAt: string | undefined,
): Date | null {
  const days = requirements.options.expiresInDays;
  if (days === null || !createdAt) return null;
  return new Date(new Date(createdAt).getTime() + days * 86_400_000);
}

/** The recipient the requester set up for a participant, matched by account, email or name. */
export function recipientForParticipant(
  requirements: SigningRequirements,
  participant: { userId?: number; email?: string; name: string },
): RequestRecipient | undefined {
  return requirements.recipients.find(
    (r) =>
      (r.userId !== undefined && r.userId === participant.userId) ||
      (r.email !== undefined && r.email === participant.email) ||
      (r.label !== "" && r.label === participant.name),
  );
}

/** Picks the recipient matching this user, or the first signer when none does. */
export function requirementsFor(
  requirements: SigningRequirements | null,
  me: { userId?: number; username?: string; email?: string },
  request: {
    createdAt?: string;
    participants?: { name: string; status: string }[];
  } = {},
): MyRequirements {
  if (!requirements) return ANYWHERE;
  const { recipients, fields } = requirements;
  const recipient =
    recipients.find(
      (r) =>
        r.key === "everyone" ||
        (me.userId !== undefined && r.userId === me.userId) ||
        (me.email && r.email === me.email) ||
        (me.username && r.label === me.username),
    ) ?? recipients.find((r) => r.role === "signer");
  if (!recipient) return ANYWHERE;
  const mine = fields.filter((field) => field.recipientKey === recipient.key);
  const boxes = mine.filter((field) => PLACED_KINDS.includes(field.kind));
  const { options } = requirements;
  const signed = new Set(
    (request.participants ?? [])
      .filter((p) => p.status === "SIGNED")
      .map((p) => p.name),
  );
  const before = recipients.slice(0, recipients.indexOf(recipient));
  const expiry = expiresAt(requirements, request.createdAt);
  return {
    role: recipient.role,
    level: recipient.level,
    boxes: boxes.length > 0 ? boxes : null,
    autoFields: mine.filter((field) => !PLACED_KINDS.includes(field.kind)),
    waitingFor: requirements.ordered
      ? before
          .filter((r) => r.role !== "copy" && !signed.has(r.label))
          .map((r) => r.label)
      : [],
    expired: expiry !== null && Date.now() > expiry.getTime(),
    accessCode: Boolean(recipient.email) && options.accessCode,
    consent: options.consent,
    message: options.message,
  };
}

/** A box counts as signed once a placed mark's centre falls inside it. */
export function isBoxFilled(
  box: RequestField,
  marks: {
    pageIndex: number;
    x: number;
    y: number;
    width: number;
    height: number;
  }[],
): boolean {
  return marks.some((mark) => {
    const cx = mark.x + mark.width / 2;
    const cy = mark.y + mark.height / 2;
    return (
      mark.pageIndex === box.pageIndex &&
      cx >= box.x &&
      cx <= box.x + box.width &&
      cy >= box.y &&
      cy <= box.y + box.height
    );
  });
}

const escapeXml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

/** A dashed placeholder the viewer can draw as a mark, optionally naming whose it is. */
export function signBoxImage(
  label: string,
  color = "rgb(217, 119, 6)",
  owner?: string,
): string {
  const text = (value: string, y: number, size: number, weight: number) =>
    `<text x="120" y="${y}" font-family="Helvetica, Arial, sans-serif" font-size="${size}" font-weight="${weight}" fill="${color}" text-anchor="middle">${escapeXml(clip(value, 20))}</text>`;
  const lines = owner
    ? text(label, 56, 22, 700) + text(owner, 86, 17, 400)
    : text(label, 68, 22, 600);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120" viewBox="0 0 240 120"><rect x="3" y="3" width="234" height="114" rx="8" fill="${color}" fill-opacity="0.1" stroke="${color}" stroke-width="4" stroke-dasharray="12 8"/>${lines}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
