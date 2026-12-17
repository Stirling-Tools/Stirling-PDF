import type { ReactNode } from "react";

export type BadgeTone = "neutral" | "solo" | "combined" | "baseline" | "local" | "precomputed" | "warn" | "danger" | "ok";

export function Badge({ tone = "neutral", children, title }: { tone?: BadgeTone; children: ReactNode; title?: string }) {
  return (
    <span className={`badge badge-${tone}`} title={title}>
      {children}
    </span>
  );
}

export function Swatch({ color }: { color: string }) {
  return <span className="swatch" style={{ background: color }} aria-hidden />;
}
