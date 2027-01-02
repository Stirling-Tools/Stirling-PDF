import { createElement, type ReactNode } from "react";

const TOOLTIP_TAG = /<(\/?)(b|strong|code|em|i|br)\s*>/gi;

/**
 * Renders plain tooltip copy while converting the small inline tag allowlist
 * legacy translations still carry. Anything outside the allowlist stays text,
 * so translated strings cannot inject markup or attributes.
 */
export function renderTooltipText(value: ReactNode): ReactNode {
  if (typeof value !== "string" || !value.includes("<")) return value;

  const root: ReactNode[] = [];
  const stack: Array<{
    tag: string;
    key: string;
    children: ReactNode[];
  }> = [];
  let current = root;
  let lastIndex = 0;
  let changed = false;

  for (const match of value.matchAll(TOOLTIP_TAG)) {
    const index = match.index ?? 0;
    const text = value.slice(lastIndex, index);
    if (text) current.push(text);
    lastIndex = index + match[0].length;

    const closing = match[1] === "/";
    const tag = match[2].toLowerCase();
    if (tag === "br" && !closing) {
      current.push(createElement("br", { key: `br-${index}` }));
      changed = true;
      continue;
    }
    if (!closing) {
      const frame = { tag, key: `${tag}-${index}`, children: [] };
      stack.push(frame);
      current = frame.children;
      continue;
    }

    const openIndex = stack.map((frame) => frame.tag).lastIndexOf(tag);
    if (openIndex === -1) {
      current.push(match[0]);
      continue;
    }
    while (stack.length > openIndex) {
      const frame = stack.pop()!;
      const element = createElement(
        frame.tag,
        { key: frame.key },
        ...frame.children,
      );
      current = stack.length ? stack[stack.length - 1].children : root;
      current.push(element);
      changed = true;
    }
  }

  const rest = value.slice(lastIndex);
  if (rest) current.push(rest);
  while (stack.length > 0) {
    const frame = stack.pop()!;
    const element = createElement(
      frame.tag,
      { key: frame.key },
      ...frame.children,
    );
    current = stack.length ? stack[stack.length - 1].children : root;
    current.push(element);
    changed = true;
  }

  if (!changed) return value;
  return root.length === 1 ? root[0] : root;
}
