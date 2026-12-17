import { useEffect, useRef, useState } from "react";
import { fetchSamplePdf } from "../../api/client";
import { thumbnailDataUrl } from "../../lib/pdf";
import { useSeen } from "../../hooks/useSmallHooks";

const cache = new Map<string, Promise<string>>();

function thumbFor(id: string): Promise<string> {
  let p = cache.get(id);
  if (!p) {
    p = fetchSamplePdf(id).then((bytes) => thumbnailDataUrl(bytes));
    p.catch(() => cache.delete(id));
    cache.set(id, p);
  }
  return p;
}

export function Thumbnail({ sampleId, alt }: { sampleId: string; alt: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const seen = useSeen(ref, "200px");
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!seen) return;
    let alive = true;
    thumbFor(sampleId)
      .then((url) => alive && setSrc(url))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [seen, sampleId]);

  return (
    <div ref={ref} className="thumb">
      {src ? <img src={src} alt={alt} /> : <span className="thumb-placeholder">{failed ? "No preview" : ""}</span>}
    </div>
  );
}
