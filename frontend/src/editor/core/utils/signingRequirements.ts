/** What the sender asks each signer for. */
export type SignatureLevel = "drawn" | "certificate" | "both";

export type SignBoxKind = "signature" | "initials";

/** A box the sender placed, in page fractions like placed signatures. */
export interface SignBox {
  id: string;
  kind: SignBoxKind;
  pageIndex: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SigningRequirements {
  level: SignatureLevel;
  /** Null lets signers sign anywhere. */
  boxes: SignBox[] | null;
}

export const DEFAULT_REQUIREMENTS: SigningRequirements = {
  level: "both",
  boxes: null,
};

const BOX_SIZE: Record<SignBoxKind, { width: number; height: number }> = {
  signature: { width: 0.3, height: 0.07 },
  initials: { width: 0.12, height: 0.05 },
};

/** Stands in for the sender placing a box on the document. */
export function sampleSignBox(kind: SignBoxKind, index: number): SignBox {
  const size = BOX_SIZE[kind];
  return {
    id: `box-${Date.now()}-${index}`,
    kind,
    pageIndex: 0,
    x: kind === "signature" ? 0.6 : 0.1,
    y: 0.82 - (index % 3) * 0.1,
    ...size,
  };
}

/*
 * Requests don't carry these yet, so the sender's choice is kept in this
 * browser by document name, for the signing view to read back.
 */
const STORAGE_KEY = "stirling:sign:requirements-mock";

function readAll(): Record<string, SigningRequirements> {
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
): SigningRequirements {
  return readAll()[documentName] ?? DEFAULT_REQUIREMENTS;
}

/** A box counts as signed once a placed mark's centre falls inside it. */
export function isBoxFilled(
  box: SignBox,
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

/** A dashed placeholder the viewer can draw as a read-only mark. */
export function signBoxImage(label: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="80" viewBox="0 0 300 80"><rect x="2" y="2" width="296" height="76" rx="6" fill="rgba(255,196,0,0.12)" stroke="#d97706" stroke-width="3" stroke-dasharray="10 6"/><text x="150" y="48" font-family="Helvetica, Arial, sans-serif" font-size="22" font-weight="600" fill="#b45309" text-anchor="middle">${label}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
