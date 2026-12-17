import { useCallback, useEffect, useState } from "react";

export type TopView = "parse" | "schemas" | "architecture" | "features";

export interface HashView {
  view: TopView;
  engine: string | null;
}

// #schemas/<engine>, #architecture/<section> or #features/<demo>; anything else is the parse view. "engine" holds the sub-page.
export function parseHash(hash: string): HashView {
  const [head, sub] = hash.replace(/^#\/?/, "").split("/");
  return head === "schemas" || head === "architecture" || head === "features" ? { view: head, engine: sub || null } : { view: "parse", engine: null };
}

export function toHash(v: HashView): string {
  return v.view === "parse" ? "#parse" : `#${v.view}${v.engine ? `/${v.engine}` : ""}`;
}

export function useHashView(): [HashView, (v: HashView) => void] {
  const [state, setState] = useState(() => parseHash(window.location.hash));
  useEffect(() => {
    const on = () => setState(parseHash(window.location.hash));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const set = useCallback((v: HashView) => {
    window.location.hash = toHash(v);
    setState(v);
  }, []);
  return [state, set];
}
