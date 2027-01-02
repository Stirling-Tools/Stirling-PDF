import React, { createElement, useLayoutEffect, useRef, useState } from "react";
import styles from "@editor/components/shared/tooltip/Tooltip.module.css";
import { TooltipTip } from "@editor/types/tips";

const TOOLTIP_TAG = /<(\/?)(b|strong|code|em|i|br)\s*>/gi;

/**
 * Renders plain tooltip copy while converting the small inline tag allowlist
 * legacy translations still carry. Anything outside the allowlist stays text,
 * so translated strings cannot inject markup or attributes.
 */
export function renderTooltipText(value: React.ReactNode): React.ReactNode {
  if (typeof value !== "string" || !value.includes("<")) return value;

  const root: React.ReactNode[] = [];
  const stack: Array<{
    tag: string;
    key: string;
    children: React.ReactNode[];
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

interface TooltipContentProps {
  content?: React.ReactNode;
  tips?: TooltipTip[];
  extraRightPadding?: number;
}

export const TooltipContent: React.FC<TooltipContentProps> = ({
  content,
  tips,
  extraRightPadding = 0,
}) => {
  const bodyRef = useRef<HTMLDivElement>(null);
  const scrolls = useScrolls(bodyRef);
  return (
    <div
      ref={bodyRef}
      // A body that scrolls takes focus, so a keyboard can scroll it too.
      tabIndex={scrolls ? 0 : undefined}
      className={`${styles["tooltip-body"]}`}
      style={{
        color: "var(--c-text)",
        padding: `16px ${16 + extraRightPadding}px 16px 16px`,
        fontSize: "14px",
        lineHeight: "1.6",
      }}
    >
      <div style={{ color: "var(--c-text)" }}>
        {tips ? (
          <>
            {tips.map((tip, index) => (
              <div
                key={index}
                style={{ marginBottom: index < tips.length - 1 ? "24px" : "0" }}
              >
                {tip.title && (
                  <div
                    style={{
                      display: "inline-block",
                      backgroundColor: "var(--c-primary-tint)",
                      color: "var(--c-text)",
                      padding: "6px 12px",
                      borderRadius: "16px",
                      fontSize: "12px",
                      fontWeight: "600",
                      marginBottom: "12px",
                    }}
                  >
                    {tip.title}
                  </div>
                )}
                {tip.description && (
                  <p
                    style={{
                      margin: "0 0 12px 0",
                      color: "var(--c-text-muted)",
                      fontSize: "13px",
                    }}
                  >
                    {renderTooltipText(tip.description)}
                  </p>
                )}
                {tip.bullets && tip.bullets.length > 0 && (
                  <ul
                    style={{
                      margin: "0",
                      paddingLeft: "16px",
                      color: "var(--c-text-muted)",
                      fontSize: "13px",
                    }}
                  >
                    {tip.bullets.map((bullet, bulletIndex) => (
                      <li key={bulletIndex} style={{ marginBottom: "6px" }}>
                        {renderTooltipText(bullet)}
                      </li>
                    ))}
                  </ul>
                )}
                {tip.body && (
                  <div style={{ marginTop: "12px" }}>{tip.body}</div>
                )}
              </div>
            ))}
            {content && <div style={{ marginTop: "24px" }}>{content}</div>}
          </>
        ) : (
          content
        )}
      </div>
    </div>
  );
};

function useScrolls(ref: React.RefObject<HTMLElement | null>): boolean {
  const [scrolls, setScrolls] = useState(false);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () =>
      setScrolls(element.scrollHeight > element.clientHeight);
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    if (element.firstElementChild) observer.observe(element.firstElementChild);
    measure();
    return () => observer.disconnect();
  }, [ref]);
  return scrolls;
}
