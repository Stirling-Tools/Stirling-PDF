const CANDIDATE_DELIMITERS = [",", ";", "\t", "|"];
const SNIFF_ROWS = 20;

/** RFC 4180, tolerating bare CR and LF line endings. */
export function parseCsv(
  text: string,
  delimiter: string,
  maxRows = Infinity,
): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  const endRow = () => {
    row.push(field);
    rows.push(row);
    row = [];
    field = "";
  };

  for (let i = 0; i < text.length && rows.length < maxRows; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch !== '"') field += ch;
      else if (text[i + 1] === '"') {
        field += '"';
        i++;
      } else inQuotes = false;
    } else if (ch === '"' && field === "") {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      endRow();
      if (ch === "\r" && text[i + 1] === "\n") i++;
    } else {
      field += ch;
    }
  }
  if ((field || row.length > 0) && rows.length < maxRows) endRow();
  while (rows.length > 0 && rows[rows.length - 1].every((f) => f === "")) {
    rows.pop();
  }
  return rows;
}

/**
 * The delimiter that splits the opening rows into the most columns, counting
 * only rows that agree on the width. European Excel exports CSV with semicolons.
 */
export function detectDelimiter(text: string): string {
  let best = ",";
  let bestScore = 0;
  for (const delimiter of CANDIDATE_DELIMITERS) {
    const rows = parseCsv(text, delimiter, SNIFF_ROWS);
    const width = rows[0]?.length ?? 0;
    if (width < 2) continue;
    const agreeing = rows.filter((row) => row.length === width).length;
    const score = (agreeing / rows.length) * 1000 + width;
    if (score > bestScore) {
      best = delimiter;
      bestScore = score;
    }
  }
  return best;
}

const POINT_NUMBER =
  /^-?(\d+|[1-9]\d{0,2}(,\d{3})+)(\.\d+)?([eE][+-]?\d+)?%?$/;
const COMMA_NUMBER =
  /^-?(\d+|[1-9]\d{0,2}(\.\d{3})+)(,\d+)?([eE][+-]?\d+)?%?$/;

/**
 * Whether a column writes decimals with a comma. Decided per column, as values
 * such as "1,000" read either way; a column of only those counts as thousands.
 */
export function usesDecimalComma(values: readonly string[]): boolean {
  let balance = 0;
  for (const value of values) {
    const trimmed = value.trim();
    balance +=
      Number(COMMA_NUMBER.test(trimmed)) - Number(POINT_NUMBER.test(trimmed));
  }
  return balance > 0;
}

/** Null for text that is not a plain or thousands-separated number. */
export function toNumber(value: string, decimalComma = false): number | null {
  const trimmed = value.trim();
  if (!(decimalComma ? COMMA_NUMBER : POINT_NUMBER).test(trimmed)) return null;
  return Number(
    decimalComma
      ? trimmed.replace(/[.%]/g, "").replace(",", ".")
      : trimmed.replace(/[,%]/g, ""),
  );
}

/** Numbers before text, blanks last whichever way the column is sorted. */
export function compareCells(
  a: string,
  b: string,
  ascending: boolean,
  decimalComma = false,
): number {
  const blankA = a.trim() === "";
  const blankB = b.trim() === "";
  if (blankA || blankB) return Number(blankA) - Number(blankB);
  const numA = toNumber(a, decimalComma);
  const numB = toNumber(b, decimalComma);
  let order: number;
  if (numA !== null && numB !== null) order = numA - numB;
  else if (numA !== null) order = -1;
  else if (numB !== null) order = 1;
  else order = a.localeCompare(b, undefined, { numeric: true });
  return ascending ? order : -order;
}
