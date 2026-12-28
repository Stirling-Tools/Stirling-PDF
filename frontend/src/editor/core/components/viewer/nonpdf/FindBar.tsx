import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { Icon } from "@editor/ui/Icon";
import { Input } from "@editor/ui/Input";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";
import {
  MAX_MATCHES,
  findMatches,
  type TextMatch,
} from "@editor/components/viewer/nonpdf/textSearch";

export interface FindState {
  query: string;
  setQuery: (query: string) => void;
  matches: TextMatch[];
  /** Position in `matches`, or -1 with none. */
  active: number;
  step: (delta: 1 | -1) => void;
}

/** `textAt` must be memoised: a new identity searches everything again. */
export function useFind(
  count: number,
  textAt: (item: number) => string,
): FindState {
  const [query, setQueryState] = useState("");
  const [position, setPosition] = useState(0);
  const deferredQuery = useDeferredValue(query);
  const matches = useMemo(
    () => findMatches(count, textAt, deferredQuery),
    [count, textAt, deferredQuery],
  );

  const setQuery = useCallback((next: string) => {
    setQueryState(next);
    setPosition(0);
  }, []);
  const total = matches.length;
  const active = total === 0 ? -1 : Math.min(position, total - 1);
  const step = useCallback(
    (delta: 1 | -1) => {
      if (total > 0) setPosition((active + delta + total) % total);
    },
    [active, total],
  );

  return { query, setQuery, matches, active, step };
}

/**
 * Takes over Ctrl/Cmd+F while mounted: the views it serves only keep on-screen
 * rows in the DOM, so the browser's own find would miss most of the file.
 */
export function FindBar({ find }: { find: FindState }) {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);
  const { query, setQuery, matches, active, step } = find;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      if (event.key.toLowerCase() !== "f" || event.shiftKey) return;
      // Another surface, such as a modal's own search, already claimed it.
      if (event.defaultPrevented) return;
      event.preventDefault();
      inputRef.current?.focus();
      inputRef.current?.select();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  const total =
    matches.length === MAX_MATCHES
      ? `${MAX_MATCHES.toLocaleString()}+`
      : matches.length.toLocaleString();

  return (
    <div className={`nonpdf-find ${privateContentClassName}`} role="search">
      <Input
        ref={inputRef}
        inputSize="sm"
        value={query}
        leadingIcon={<Icon name="search" size="0.85rem" />}
        placeholder={t("viewer.nonPdf.find", "Find")}
        aria-label={t("viewer.nonPdf.find", "Find")}
        onChange={(event) => setQuery(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            step(event.shiftKey ? -1 : 1);
          } else if (event.key === "Escape" && query) {
            event.stopPropagation();
            setQuery("");
          }
        }}
      />
      {query && (
        <>
          <span className="nonpdf-find__count" role="status">
            {t("viewer.nonPdf.findCount", "{{current}} of {{total}}", {
              current: (active + 1).toLocaleString(),
              total,
            })}
          </span>
          <ActionIcon
            variant="tertiary"
            size="sm"
            aria-label={t("viewer.search.previous", "Previous result")}
            disabled={matches.length === 0}
            onClick={() => step(-1)}
          >
            <Icon name="chevron-up" size="1rem" />
          </ActionIcon>
          <ActionIcon
            variant="tertiary"
            size="sm"
            aria-label={t("viewer.search.next", "Next result")}
            disabled={matches.length === 0}
            onClick={() => step(1)}
          >
            <Icon name="chevron-down" size="1rem" />
          </ActionIcon>
        </>
      )}
    </div>
  );
}
