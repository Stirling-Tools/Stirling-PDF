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

/**
 * Null for text that is not a plain or thousands-separated number. With
 * `decimalComma`, "1.234,5" is read as 1234.5.
 */
export function toNumber(value: string, decimalComma = false): number | null {
  let trimmed = value.trim();
  if (decimalComma) {
    trimmed = trimmed.replace(/[.,]/g, (mark) => (mark === "," ? "." : ","));
  }
  if (!/^-?(\d+|\d{1,3}(,\d{3})+)(\.\d+)?([eE][+-]?\d+)?%?$/.test(trimmed))
    return null;
  return Number(trimmed.replace(/[,%]/g, ""));
}

/**
 * Which columns write decimals with a comma. "1.234" alone reads either way, so
 * a column is judged by its unambiguous cells. In a semicolon file, a column
 * with none follows the others, as the whole file comes from one locale.
 */
export function findDecimalCommaColumns(
  rows: string[][],
  columnCount: number,
  delimiter: string,
): boolean[] {
  const comma = new Array<boolean>(columnCount).fill(false);
  const point = new Array<boolean>(columnCount).fill(false);
  for (const row of rows) {
    row.forEach((value, column) => {
      if (!/[.,]/.test(value)) return;
      const readsAsComma = toNumber(value, true) !== null;
      const readsAsPoint = toNumber(value) !== null;
      if (readsAsComma && !readsAsPoint) comma[column] = true;
      if (readsAsPoint && !readsAsComma) point[column] = true;
    });
  }
  const fileUsesComma =
    delimiter === ";" && comma.includes(true) && !point.includes(true);
  return comma.map(
    (found, column) => !point[column] && (found || fileUsesComma),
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
