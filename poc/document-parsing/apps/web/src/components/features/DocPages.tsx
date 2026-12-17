import { useEffect, useRef } from "react";
import type { LoadedPdf } from "../../hooks/usePdf";
import { toRect } from "../../lib/geometry";
import type { Box } from "../../types";
import { PageCanvas } from "../viewer/PageCanvas";

export type Tone = "evidence" | "review" | "hidden" | "removed" | "added" | "changed" | "moved" | "redact" | "tag" | "chunk";

export interface Mark {
  id: string;
  page: number;
  box: Box;
  tone: Tone;
  label?: string;
}

interface Props {
  loaded: LoadedPdf | null;
  width: number;
  marks: Mark[];
  activeId?: string | null;
  onMark?: (id: string) => void;
  caption?: string;
}

// Every page with tone-coloured boxes; the active mark scrolls into view.
export function DocPages({ loaded, width, marks, activeId, onMark, caption }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  // Scrolls only this column, never the page around it.
  useEffect(() => {
    const box = ref.current;
    const el = activeId ? box?.querySelector(`[data-mark="${CSS.escape(activeId)}"]`) : null;
    if (!box || !el) return;
    const y = el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - box.clientHeight / 2;
    box.scrollTo({ top: Math.max(0, y), behavior: "smooth" });
  }, [activeId]);
  if (!loaded) return <div className="fx-pages fx-loading" style={{ width }}>Opening PDF...</div>;
  return (
    <div className="fx-pages" ref={ref} style={{ width }}>
      {caption && <div className="fx-pages-caption">{caption}</div>}
      {loaded.sizes.map((s, i) => {
        const h = Math.round((width * s.height) / s.width);
        const mine = marks.filter((m) => m.page === i + 1);
        return (
          <section key={i} className="fx-page" style={{ width, height: h }}>
            <PageCanvas pdf={loaded.pdf} page={i + 1} width={width} />
            <svg className="fx-overlay" width={width} height={h}>
              {mine.map((m) => {
                const r = toRect(m.box, width, h);
                return (
                  <rect key={m.id} data-mark={m.id} className={`fx-mark fx-${m.tone} ${m.id === activeId ? "active" : ""}`} x={r.x - 2} y={r.y - 2} width={r.width + 4} height={r.height + 4} rx={3} onClick={onMark && (() => onMark(m.id))}>
                    {m.label && <title>{m.label}</title>}
                  </rect>
                );
              })}
            </svg>
            <span className="fx-page-no">p{i + 1}</span>
          </section>
        );
      })}
    </div>
  );
}
