/**
 * Re-indents JSON text without parsing it into values, so long integers keep
 * every digit. Expects valid JSON.
 */
export function indentJson(text: string): string {
  const out: string[] = [];
  let depth = 0;
  const newline = () => out.push("\n", "  ".repeat(depth));
  const tokens =
    text.match(/"(?:\\.|[^"\\])*"|[{}[\],:]|[^\s{}[\],:"]+/g) ?? [];
  tokens.forEach((token, index) => {
    const next = tokens[index + 1];
    if (token === "{" || token === "[") {
      out.push(token);
      if (next !== "}" && next !== "]") {
        depth++;
        newline();
      }
    } else if (token === "}" || token === "]") {
      const previous = tokens[index - 1];
      if (previous !== "{" && previous !== "[") {
        depth--;
        newline();
      }
      out.push(token);
    } else if (token === ",") {
      out.push(token);
      newline();
    } else {
      out.push(token === ":" ? ": " : token);
    }
  });
  return out.join("");
}
