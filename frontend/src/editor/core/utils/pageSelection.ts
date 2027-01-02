export const validatePageNumbers = (pageNumbers: string): boolean => {
  if (!pageNumbers.trim()) return false;

  // Normalize input for validation: remove spaces around commas and other spaces
  const normalized = pageNumbers.replace(/\s*,\s*/g, ",").replace(/\s+/g, "");
  const parts = normalized.split(",");

  // Regular expressions for different page number formats
  const allToken = /^all$/i; // Select all pages
  const singlePageRegex = /^[1-9]\d*$/; // Single page: positive integers only (no 0)
  const rangeRegex = /^[1-9]\d*-(?:[1-9]\d*)?$/; // Range: 1-5 or open range 10-
  const mathRegex = /^(?=.*n)[0-9n+\-*/() ]+$/; // Mathematical expressions with n and allowed chars

  return parts.every((part) => {
    if (!part) return false;
    return (
      allToken.test(part) ||
      singlePageRegex.test(part) ||
      rangeRegex.test(part) ||
      (mathRegex.test(part) && parseNFunctionTemplate(part) !== null)
    );
  });
};

/**
 * The one-based pages a selection names, read the way the backend reads `pageNumbers`,
 * so a preview shows the pages the request will change. Ascending, without duplicates;
 * a token the backend would drop matches nothing here either.
 *
 * Must stay in sync with `GeneralUtils.parsePageList` and `evaluateNFunc`: an n-function
 * is evaluated for n = 1..totalPages and truncated toward zero, and an open range
 * (`3-`) runs to the last page. N-function and range work share one expansion budget;
 * a selection that exceeds it is rejected as a whole, as the backend rejects it.
 */
export function resolvePageSelection(
  selection: string,
  totalPages: number,
): number[] {
  if (totalPages <= 0) return [];
  const pages = new Set<number>();
  const seenTokens = new Set<string>();
  let addedAll = false;
  let remainingExpansionBudget = Math.max(
    MAX_N_FUNCTION_PAGES,
    totalPages * MAX_DISTINCT_N_FUNCTIONS_AT_LIMIT,
  );
  const addIfInDocument = (page: number) => {
    if (page >= 1 && page <= totalPages) pages.add(page);
  };

  for (const rawToken of selection.split(",")) {
    const token = rawToken.trim();
    if (!token) continue;
    if (token.toLowerCase() === "all") {
      if (!addedAll) {
        addedAll = true;
        for (let page = 1; page <= totalPages; page++) pages.add(page);
      }
      continue;
    }
    if (seenTokens.has(token)) continue;
    seenTokens.add(token);

    if (token.includes("n")) {
      const template = parseNFunctionTemplate(token);
      if (template !== null) {
        if (
          totalPages > MAX_N_FUNCTION_PAGES ||
          totalPages > remainingExpansionBudget
        ) {
          return [];
        }
        remainingExpansionBudget -= totalPages;
        for (let n = 1; n <= totalPages; n++) {
          const value = evaluateArithmetic(template.replace(/n/g, String(n)));
          if (Number.isFinite(value)) addIfInDocument(Math.trunc(value));
        }
        continue;
      }
    }
    if (token.includes("-")) {
      const rangeParts = token.split("-");
      if (rangeParts.length !== 2) continue;
      const [startText, endText] = rangeParts;
      const start = parseJavaInt(startText.trim());
      const end = endText.trim() ? parseJavaInt(endText.trim()) : totalPages;
      if (Number.isNaN(start) || Number.isNaN(end)) continue;
      const first = Math.max(start, 1);
      const last = Math.min(end, totalPages);
      if (first <= last) {
        const count = last - first + 1;
        if (count > remainingExpansionBudget) return [];
        remainingExpansionBudget -= count;
        for (let page = first; page <= last; page++) {
          pages.add(page);
        }
      }
    } else {
      addIfInDocument(parseJavaInt(token));
    }
  }
  return Array.from(pages).sort((a, b) => a - b);
}

const JAVA_INT_MAX = 2147483647;

// Mirrors GeneralUtils complexity caps and aggregate expansion budget so previews
// stay bounded and reject over-complex selections the same way the backend does.
const MAX_N_FUNCTION_LENGTH = 32;
const MAX_N_FUNCTION_OCCURRENCES = 8;
const MAX_N_FUNCTION_PAGES = 10_000;
const MAX_DISTINCT_N_FUNCTIONS_AT_LIMIT = 8;

/** `Integer.parseInt`, with NaN where it throws. */
function parseJavaInt(text: string): number {
  if (!/^[+-]?\d+$/.test(text)) return NaN;
  const value = parseInt(text, 10);
  return value >= -JAVA_INT_MAX - 1 && value <= JAVA_INT_MAX ? value : NaN;
}

function parseNFunctionTemplate(token: string): string | null {
  if (!/^[0-9n+\-*/() ]+$/.test(token)) return null;
  const compact = token.replace(/ /g, "");
  if (compact.length > MAX_N_FUNCTION_LENGTH) return null;
  let occurrences = 0;
  for (const character of compact) {
    if (character === "n" && ++occurrences > MAX_N_FUNCTION_OCCURRENCES) {
      return null;
    }
  }
  let template = compact
    .replace(/([0-9n)])\(/g, "$1*(")
    .replace(/\)([0-9n])/g, ")*$1")
    .replace(/(\d)(?=n)/g, "$1*");
  while (template.includes("nn")) {
    template = template.replace(/nn/g, "n*n");
  }
  try {
    evaluateArithmetic(template.replace(/n/g, "1"));
    return template;
  } catch {
    return null;
  }
}

/** `+ - * /`, parentheses and unary minus over decimal integers, as doubles. */
function evaluateArithmetic(expression: string): number {
  let index = 0;
  const peek = () => expression[index];
  const fail = (): never => {
    throw new Error(`Invalid expression: ${expression}`);
  };

  const parseSum = (): number => {
    let value = parseProduct();
    while (peek() === "+" || peek() === "-") {
      const operator = expression[index++];
      const right = parseProduct();
      value = operator === "+" ? value + right : value - right;
    }
    return value;
  };
  const parseProduct = (): number => {
    let value = parseUnary();
    while (peek() === "*" || peek() === "/") {
      const operator = expression[index++];
      const right = parseUnary();
      value = operator === "*" ? value * right : value / right;
    }
    return value;
  };
  const parseUnary = (): number => {
    if (peek() === "-") {
      index++;
      return -parseUnary();
    }
    if (peek() === "(") {
      index++;
      const value = parseSum();
      if (peek() !== ")") fail();
      index++;
      return value;
    }
    const digits = /^\d+/.exec(expression.slice(index));
    if (!digits) return fail();
    index += digits[0].length;
    return Number(digits[0]);
  };

  const value = parseSum();
  if (index !== expression.length) fail();
  return value;
}
