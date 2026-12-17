import type { ReactNode } from "react";

export function Section({ title, lead, children }: { title: string; lead?: ReactNode; children: ReactNode }) {
  return (
    <article className="arch-section">
      <h2>{title}</h2>
      {lead && <p className="arch-lead">{lead}</p>}
      {children}
    </article>
  );
}
