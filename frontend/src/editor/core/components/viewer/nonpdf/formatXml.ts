const escapeText = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escapeAttribute = (text: string) =>
  escapeText(text).replace(/"/g, "&quot;");

const isBlankText = (node: Node) =>
  node.nodeType === Node.TEXT_NODE && !node.nodeValue?.trim();

function openingTag(element: Element, close: string): string {
  const attributes = Array.from(
    element.attributes,
    (attr) => ` ${attr.name}="${escapeAttribute(attr.value)}"`,
  ).join("");
  return `<${element.nodeName}${attributes}${close}`;
}

function inline(node: Node): string {
  switch (node.nodeType) {
    case Node.TEXT_NODE:
      return escapeText(node.nodeValue ?? "");
    case Node.CDATA_SECTION_NODE:
      return `<![CDATA[${node.nodeValue}]]>`;
    case Node.COMMENT_NODE:
      return `<!--${node.nodeValue}-->`;
    case Node.PROCESSING_INSTRUCTION_NODE:
      return `<?${node.nodeName} ${node.nodeValue}?>`;
    case Node.ELEMENT_NODE: {
      const element = node as Element;
      const content = Array.from(element.childNodes, inline).join("");
      return content
        ? `${openingTag(element, ">")}${content}</${element.nodeName}>`
        : openingTag(element, "/>");
    }
    default:
      return new XMLSerializer().serializeToString(node);
  }
}

function write(node: Node, depth: number, lines: string[]): void {
  const indent = "  ".repeat(depth);
  const children = Array.from(node.childNodes).filter((c) => !isBlankText(c));
  const has = (type: number) => children.some((c) => c.nodeType === type);
  // Indenting around text would add whitespace that belongs to the content.
  // CDATA beside elements and no text is a block of its own, not mixed content.
  const keepInline =
    has(Node.TEXT_NODE) ||
    (has(Node.CDATA_SECTION_NODE) && !has(Node.ELEMENT_NODE));
  if (node.nodeType !== Node.ELEMENT_NODE || keepInline || !children.length) {
    lines.push(indent + inline(node));
    return;
  }
  const element = node as Element;
  lines.push(indent + openingTag(element, ">"));
  children.forEach((child) => write(child, depth + 1, lines));
  lines.push(`${indent}</${element.nodeName}>`);
}

/** Indents well-formed XML; null when it does not parse. */
export function indentXml(source: string): string | null {
  const parsed = new DOMParser().parseFromString(source, "application/xml");
  if (parsed.getElementsByTagName("parsererror").length > 0) return null;
  const lines: string[] = [];
  // The parser consumes the declaration, so it is carried over as written.
  const declaration = /^\s*<\?xml\s[^?]*\?>/.exec(source);
  if (declaration) lines.push(declaration[0].trim());
  parsed.childNodes.forEach((node) => write(node, 0, lines));
  return lines.join("\n");
}
