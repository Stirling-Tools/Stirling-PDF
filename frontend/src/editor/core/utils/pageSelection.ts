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
      mathRegex.test(part)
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
 * (`3-`) runs to the last page. Work is bounded by `totalPages`, whatever the input.
 */
export function resolvePageSelection(
  selection: string,
  totalPages: number,
): number[] {
  const pages = new Set<number>();
  const addIfInDocument = (page: number) => {
    if (page >= 1 && page <= totalPages) pages.add(page);
  };

  for (const rawToken of selection.split(",")) {
    const token = rawToken.trim();
    if (!token) continue;
    if (token.toLowerCase() === "all") {
      for (let page = 1; page <= totalPages; page++) pages.add(page);
    } else if (token.includes("n") && isNFunction(token)) {
      for (let n = 1; n <= totalPages; n++) {
        const value = evaluateNFunction(token, n);
        if (Number.isFinite(value)) addIfInDocument(Math.trunc(value));
      }
    } else if (token.includes("-")) {
      const [startText, endText = ""] = token.split("-");
      const start = parseJavaInt(startText.trim());
      const end = endText.trim() ? parseJavaInt(endText.trim()) : totalPages;
      if (Number.isNaN(start) || Number.isNaN(end)) continue;
      for (
        let page = Math.max(start, 1);
        page <= Math.min(end, totalPages);
        page++
      ) {
        pages.add(page);
      }
    } else {
      addIfInDocument(parseJavaInt(token));
    }
  }
  return Array.from(pages).sort((a, b) => a - b);
}

const JAVA_INT_MAX = 2147483647;

/** `Integer.parseInt`, with NaN where it throws. */
function parseJavaInt(text: string): number {
  if (!/^[+-]?\d+$/.test(text)) return NaN;
  const value = parseInt(text, 10);
  return value >= -JAVA_INT_MAX - 1 && value <= JAVA_INT_MAX ? value : NaN;
}

function isNFunction(token: string): boolean {
  if (!/^[0-9n+\-*/() ]+$/.test(token)) return false;
  try {
    evaluateNFunction(token, 1);
    return true;
  } catch {
    return false;
  }
}

/** The backend's `sanitizeNFunction` rewrite, then arithmetic. Throws on bad syntax. */
function evaluateNFunction(token: string, n: number): number {
  let expression = token
    .replace(/ /g, "")
    .replace(/([0-9n)])\(/g, "$1*(")
    .replace(/\)([0-9n)])/g, ")*$1")
    .replace(/(\d)(?=n)/g, "$1*");
  while (expression.includes("nn")) {
    expression = expression.replace(/nn/g, "n*n");
  }
  return evaluateArithmetic(expression.replace(/n/g, String(n)));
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
