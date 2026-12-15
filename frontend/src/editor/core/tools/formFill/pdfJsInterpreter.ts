/**
 * Minimal statement interpreter for PDF button/field JavaScript actions.
 *
 * The Tauri webview CSP forbids string compilation (`new Function`), so
 * Acrobat-style scripts run here instead: single calls and assignments on the
 * mocked Acrobat roots (`this`/`doc`, `app`, `event`) with literal arguments.
 * Anything unsupported is skipped, matching the previous swallow-unsupported
 * behaviour. Callers keep their keyword pre-filter; this never evaluates
 * arbitrary code.
 */

export interface PdfJsRoots {
  app: Record<string, unknown>;
  doc: Record<string, unknown>;
  event: Record<string, unknown>;
}

type EvalResult = { ok: true; value: unknown } | { ok: false };
const FAIL: EvalResult = { ok: false };
const ok = (value: unknown): EvalResult => ({ ok: true, value });

function isControlHeaderOnly(chunk: string): boolean {
  const trimmed = chunk.trim();
  if (/^(else|do)$/.test(trimmed)) return true;
  const match = /^(?:else\s+)?(if|for|while|switch|with)\s*\(/.exec(trimmed);
  if (!match) return false;
  let depth = 0;
  let quote: string | null = null;
  for (let i = match[0].length - 1; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") quote = ch;
    else if (ch === "(") depth++;
    else if (ch === ")" && --depth === 0) {
      return trimmed.slice(i + 1).trim() === "";
    }
  }
  return false;
}

function splitTopLevel(input: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let current = "";
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      current += ch;
      if (ch === "\\" && i + 1 < input.length) {
        current += input[++i];
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === "/" && input[i + 1] === "/") {
      const newline = input.indexOf("\n", i);
      i = newline === -1 ? input.length : newline - 1;
      continue;
    }
    if (ch === "/" && input[i + 1] === "*") {
      const close = input.indexOf("*/", i + 2);
      i = close === -1 ? input.length : close + 1;
      current += " ";
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === "(" || ch === "[" || ch === "{") {
      depth++;
      current += ch;
      continue;
    }
    if (ch === ")" || ch === "]" || ch === "}") {
      depth = Math.max(0, depth - 1);
      current += ch;
      continue;
    }
    if (
      depth === 0 &&
      (ch === separator || (separator === ";" && ch === "\n"))
    ) {
      const trimmed = current.trimEnd();
      const continues =
        isControlHeaderOnly(current) ||
        (ch === "\n" &&
          (trimmed === "" || "=+-*/%,.".includes(trimmed[trimmed.length - 1])));
      if (!continues) {
        parts.push(current);
        current = "";
        continue;
      }
      current += " ";
      continue;
    }
    current += ch;
  }
  parts.push(current);
  return parts;
}

function parseStringLiteral(token: string): string | null {
  const quote = token[0];
  if (quote !== "'" && quote !== '"' && quote !== "`") return null;
  let out = "";
  for (let i = 1; i < token.length; i++) {
    const ch = token[i];
    if (ch === quote) {
      return i === token.length - 1 ? out : null;
    }
    if (ch === "\n" && quote !== "`") return null;
    if (quote === "`" && ch === "$" && token[i + 1] === "{") return null;
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    const esc = token[++i];
    if (esc === undefined) return null;
    if (esc === "x") {
      const hex = token.slice(i + 1, i + 3);
      if (!/^[0-9a-fA-F]{2}$/.test(hex)) return null;
      out += String.fromCharCode(parseInt(hex, 16));
      i += 2;
    } else if (esc === "u") {
      if (token[i + 1] === "{") {
        const close = token.indexOf("}", i + 2);
        const hex = close === -1 ? "" : token.slice(i + 2, close);
        if (!/^[0-9a-fA-F]+$/.test(hex)) return null;
        const codePoint = parseInt(hex, 16);
        if (codePoint > 0x10ffff) return null;
        out += String.fromCodePoint(codePoint);
        i = close;
      } else {
        const hex = token.slice(i + 1, i + 5);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) return null;
        out += String.fromCharCode(parseInt(hex, 16));
        i += 4;
      }
    } else if (esc === "\n") {
      continue;
    } else {
      const escapes: Record<string, string> = {
        n: "\n",
        t: "\t",
        r: "\r",
        b: "\b",
        f: "\f",
        v: "\v",
        "0": "\0",
      };
      out += escapes[esc] ?? esc;
    }
  }
  return null;
}

function resolveIdentifier(path: string, roots: PdfJsRoots): EvalResult {
  const segments = path.split(".");
  let target: unknown;
  if (segments[0] === "this" || segments[0] === "doc") {
    target = roots.doc;
  } else if (segments[0] === "app") {
    target = roots.app;
  } else if (segments[0] === "event") {
    target = roots.event;
  } else {
    return FAIL;
  }
  for (const segment of segments.slice(1)) {
    if (target === null || typeof target !== "object") return FAIL;
    if (!(segment in target)) return FAIL;
    target = (target as Record<string, unknown>)[segment];
  }
  return ok(target);
}

function evaluateLiteral(token: string, roots: PdfJsRoots): EvalResult {
  const trimmed = token.trim();
  if (trimmed === "") return FAIL;

  const first = trimmed[0];
  if (first === "'" || first === '"' || first === "`") {
    const parsed = parseStringLiteral(trimmed);
    return parsed === null ? FAIL : ok(parsed);
  }
  if (trimmed === "true") return ok(true);
  if (trimmed === "false") return ok(false);
  if (trimmed === "null") return ok(null);
  if (trimmed === "undefined") return ok(undefined);
  if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(trimmed)) {
    return ok(Number(trimmed));
  }
  if (/^[+-]?0[xX][0-9a-fA-F]+$/.test(trimmed)) {
    return ok(parseInt(trimmed, 16));
  }
  if (first === "{" && trimmed.endsWith("}")) {
    return evaluateObject(trimmed.slice(1, -1), roots);
  }
  if (first === "[" && trimmed.endsWith("]")) {
    return evaluateArray(trimmed.slice(1, -1), roots);
  }
  if (/^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)*$/.test(trimmed)) {
    return resolveIdentifier(trimmed, roots);
  }
  return FAIL;
}

function evaluateObject(source: string, roots: PdfJsRoots): EvalResult {
  if (source.trim() === "") return ok({});
  const result: Record<string, unknown> = {};
  for (const part of splitTopLevel(source, ",")) {
    if (part.trim() === "") continue;
    const colon = findTopLevelColon(part);
    if (colon === -1) return FAIL;
    const keyToken = part.slice(0, colon).trim();
    let key: string | null = null;
    if (keyToken.startsWith("'") || keyToken.startsWith('"')) {
      key = parseStringLiteral(keyToken);
    } else if (/^[A-Za-z_$][\w$]*$/.test(keyToken)) {
      key = keyToken;
    }
    if (key === null) return FAIL;
    const value = evaluateLiteral(part.slice(colon + 1), roots);
    if (!value.ok) return FAIL;
    result[key] = value.value;
  }
  return ok(result);
}

function evaluateArray(source: string, roots: PdfJsRoots): EvalResult {
  if (source.trim() === "") return ok([]);
  const values: unknown[] = [];
  for (const part of splitTopLevel(source, ",")) {
    if (part.trim() === "") continue;
    const value = evaluateLiteral(part, roots);
    if (!value.ok) return FAIL;
    values.push(value.value);
  }
  return ok(values);
}

function findTopLevelColon(input: string): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") quote = ch;
    else if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]" || ch === "}") depth--;
    else if (ch === ":" && depth === 0) return i;
  }
  return -1;
}

const ASSIGNMENT_RE = /^(this|doc|app|event)\.([A-Za-z_$][\w$]*)\s*=\s*(.+)$/s;
const CALL_RE = /^(this|doc|app|event)\.([A-Za-z_$][\w$]*)\s*\((.*)\)$/s;

function rootFor(name: string, roots: PdfJsRoots): Record<string, unknown> {
  if (name === "app") return roots.app;
  if (name === "event") return roots.event;
  return roots.doc;
}

function executeStatement(statement: string, roots: PdfJsRoots): void {
  const trimmed = statement.trim();
  if (!trimmed) return;

  const assignment = ASSIGNMENT_RE.exec(trimmed);
  if (assignment) {
    const [, rootName, property, valueSource] = assignment;
    const value = evaluateLiteral(valueSource, roots);
    if (!value.ok) {
      console.debug(
        `[PDF JS] Unsupported assignment skipped: ${trimmed.slice(0, 80)}`,
      );
      return;
    }
    rootFor(rootName, roots)[property] = value.value;
    return;
  }

  const call = CALL_RE.exec(trimmed);
  if (call) {
    const [, rootName, method, argsSource] = call;
    const target = rootFor(rootName, roots);
    const fn = target[method];
    if (typeof fn !== "function") {
      console.debug(`[PDF JS] Unsupported API call: ${rootName}.${method}`);
      return;
    }
    const args: unknown[] = [];
    if (argsSource.trim() !== "") {
      for (const arg of splitTopLevel(argsSource, ",")) {
        const value = evaluateLiteral(arg, roots);
        if (!value.ok) {
          console.debug(
            `[PDF JS] Unsupported argument skipped: ${trimmed.slice(0, 80)}`,
          );
          return;
        }
        args.push(value.value);
      }
    }
    (fn as (...args: unknown[]) => void).apply(target, args);
    return;
  }

  console.debug(
    `[PDF JS] Unsupported script statement skipped: ${trimmed.slice(0, 80)}`,
  );
}

export function runPdfJs(script: string, roots: PdfJsRoots): void {
  for (const statement of splitTopLevel(script, ";")) {
    try {
      executeStatement(statement, roots);
    } catch (err) {
      console.debug("[PDF JS] Script statement error (unsupported API):", err);
    }
  }
}
