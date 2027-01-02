import React, { useLayoutEffect, useRef, useState } from "react";
import styles from "@editor/components/shared/tooltip/Tooltip.module.css";
import { TooltipTip } from "@editor/types/tips";
import { renderTooltipText } from "@editor/utils/tooltipText";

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
