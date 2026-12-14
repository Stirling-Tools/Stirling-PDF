import {
  type HTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  useMemo,
  useState,
} from "react";
import { Icon } from "@editor/ui/Icon";
import { useTranslation } from "react-i18next";
import { Skeleton } from "@editor/ui/Skeleton";
import {
  type CellAction,
  type DataTableColumn,
  renderCellActions,
} from "@editor/ui/dataTableColumns";
import "@editor/ui/DataTable.css";

export * from "@editor/ui/dataTableColumns";

/** Per-column presentation carried through TanStack's typed `meta` slot. */
interface ColumnMeta {
  align: "left" | "right";
  nowrap: boolean;
  fit: boolean;
  /** Visually-hidden header text for blank affordance/action columns, so the
   *  column still has an accessible name (avoids axe `empty-table-header`). */
  srHeader?: string;
}

type SortValue = string | number | boolean | null | undefined;

/** Single-column sort state (the only ordering DataTable ever applied). */
type SortState = { key: string; desc: boolean } | null;

function sortStringValue(value: unknown): string {
  if (typeof value === "number") {
    return Number.isNaN(value) || value === Infinity || value === -Infinity
      ? ""
      : String(value);
  }
  return typeof value === "string" ? value : "";
}

function compareBasic(a: SortValue, b: SortValue): number {
  if (a === b) return 0;
  if (a === null || a === undefined) return -1;
  if (b === null || b === undefined) return 1;
  return a > b ? 1 : -1;
}

function isDigit(charCode: number): boolean {
  return charCode >= 48 && charCode <= 57;
}

function findChunkEnd(str: string, start: number, numeric: boolean): number {
  let end = start + 1;
  while (end < str.length && isDigit(str.charCodeAt(end)) === numeric) end++;
  return end;
}

function compareAlphanumeric(aStr: string, bStr: string): number {
  let ai = 0;
  let bi = 0;
  while (ai < aStr.length && bi < bStr.length) {
    const aNumeric = isDigit(aStr.charCodeAt(ai));
    const bNumeric = isDigit(bStr.charCodeAt(bi));
    const aEnd = findChunkEnd(aStr, ai, aNumeric);
    const bEnd = findChunkEnd(bStr, bi, bNumeric);
    if (!aNumeric && !bNumeric) {
      const minLength = Math.min(aEnd - ai, bEnd - bi);
      for (let i = 0; i < minLength; i++) {
        const aCode = aStr.charCodeAt(ai + i);
        const bCode = bStr.charCodeAt(bi + i);
        if (aCode !== bCode) return aCode > bCode ? 1 : -1;
      }
      if (aEnd - ai !== bEnd - bi) return aEnd - ai > bEnd - bi ? 1 : -1;
      ai = aEnd;
      bi = bEnd;
      continue;
    }
    if (aNumeric !== bNumeric) return aNumeric ? 1 : -1;
    let aStart = ai;
    while (aStart < aEnd && aStr.charCodeAt(aStart) === 48) aStart++;
    let bStart = bi;
    while (bStart < bEnd && bStr.charCodeAt(bStart) === 48) bStart++;
    const aLen = aEnd - aStart;
    const bLen = bEnd - bStart;
    if (aLen !== 0 || bLen !== 0) {
      if (aLen <= 15 && bLen <= 15) {
        let an = 0;
        for (let i = aStart; i < aEnd; i++)
          an = an * 10 + (aStr.charCodeAt(i) - 48);
        let bn = 0;
        for (let i = bStart; i < bEnd; i++)
          bn = bn * 10 + (bStr.charCodeAt(i) - 48);
        if (an !== bn) return an > bn ? 1 : -1;
      } else {
        const an = parseInt(aStr.slice(ai, aEnd), 10);
        const bn = parseInt(bStr.slice(bi, bEnd), 10);
        if (an !== bn) return an > bn ? 1 : -1;
      }
    }
    ai = aEnd;
    bi = bEnd;
  }
  const countRemaining = (str: string, start: number) => {
    let count = 0;
    let index = start;
    while (index < str.length) {
      count++;
      index = findChunkEnd(str, index, isDigit(str.charCodeAt(index)));
    }
    return count;
  };
  return countRemaining(aStr, ai) - countRemaining(bStr, bi);
}

function compareSortValues(
  a: SortValue,
  b: SortValue,
  kind: "alphanumeric" | "basic",
): number {
  if (kind === "alphanumeric") {
    return compareAlphanumeric(
      sortStringValue(a).toLowerCase(),
      sortStringValue(b).toLowerCase(),
    );
  }
  return compareBasic(a, b);
}

/** Closed appearance dial — the only look choice a call-site may make. */
export type DataTableVariant = "default" | "compact" | "comfortable";

/**
 * A collapsible section of rows under a locked header. Group headers are
 * structured (title + muted meta + optional right-aligned actions), never raw
 * markup, so grouped tables stay as opinionated as flat ones. Provide `groups`
 * instead of `rows`.
 */
export interface DataTableGroup<T> {
  key: string;
  title: string;
  /** Muted sub-text on the header (e.g. "5 people · led by Dana"). */
  meta?: string;
  /** Right-aligned header actions (e.g. "Add to team", a kebab menu). */
  actions?: CellAction[];
  rows: T[];
  /** Collapse rows past this count behind a "Show all N" toggle. */
  collapseAfter?: number;
  /** Render the group's rows greyed/disabled (non-actionable, e.g. coming-soon). */
  muted?: boolean;
}

interface CollapseLabels {
  showAll: (total: number) => string;
  showLess: string;
}

export interface DataTableProps<T> {
  /** Columns built with the `column` vocabulary — never raw JSX. */
  columns: DataTableColumn<T>[];
  /** Flat rows. Provide this OR `groups`, not both. */
  rows?: T[];
  /** Grouped rows with section headers. Takes precedence over `rows`. */
  groups?: DataTableGroup<T>[];
  rowKey: (row: T) => string;

  /** Makes rows interactive (hover + click + keyboard). */
  onRowClick?: (row: T) => void;
  /** Per-row interactivity gate, checked only when `onRowClick` is set. */
  isRowInteractive?: (row: T) => boolean;
  /** Trailing affordance drawn on interactive rows. */
  rowAffordance?: "none" | "chevron";

  /** Initial sort, applied to the matching sortable column. */
  defaultSort?: { key: string; direction?: "asc" | "desc" };

  /** First-load state: renders column-shaped skeleton rows under the header. */
  loading?: boolean;
  /** Skeleton row count while loading. Defaults to 6. */
  skeletonRows?: number;
  /** Error slot — replaces the rows with an alert message row. */
  error?: ReactNode;
  /** Shown when there are no rows (and not loading / no error). Text or a node. */
  empty?: ReactNode;

  /** Content above the table (filters, search, actions), inside the surface. */
  toolbar?: ReactNode;
  /** The only appearance choice. */
  variant?: DataTableVariant;
  /** Accessible caption for the table. */
  caption?: string;
  /** Labels for a group's "show all / show less" toggle (pass translated).
   *  `showAll` receives the group's total row count. */
  collapseLabels?: CollapseLabels;
}

function SortGlyph() {
  return <Icon name="triangle" size={10} filled />;
}

const CHEVRON_COLUMN_KEY = "__affordance";

type RowPropsFn<T> = (
  original: T,
  muted?: boolean,
) => HTMLAttributes<HTMLTableRowElement>;

/**
 * The shared Stirling table. Call-sites supply data + behaviour; the component
 * owns 100% of the appearance. Columns come from the `column` vocabulary (typed
 * cell kinds, no raw markup), the surface / density / states are standardized
 * here, and the only look choice exposed is the closed `variant`. Behaviour -
 * sorting today, more later - is opt-in per column or via props.
 */
export function DataTable<T>({
  columns,
  rows = [],
  groups,
  rowKey,
  onRowClick,
  isRowInteractive,
  rowAffordance = "none",
  defaultSort,
  loading = false,
  skeletonRows = 6,
  error,
  empty,
  toolbar,
  variant = "default",
  caption,
  collapseLabels,
}: DataTableProps<T>) {
  const { t } = useTranslation();
  const resolvedCollapseLabels = collapseLabels ?? {
    showAll: (total: number) =>
      t("common.showAllTotal", "Show all {{total}}", { total }),
    showLess: t("common.showLess", "Show less"),
  };
  const [sorting, setSorting] = useState<SortState>(
    defaultSort
      ? { key: defaultSort.key, desc: defaultSort.direction === "desc" }
      : null,
  );
  const toggleSort = (key: string) =>
    setSorting((prev) => {
      if (!prev || prev.key !== key) return { key, desc: false };
      if (!prev.desc) return { key, desc: true };
      return null;
    });
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());
  const toggleGroup = (key: string) =>
    setOpenGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  // The data source is either grouped or flat; TanStack (headers, sorting for
  // the flat path) is fed the flattened rows.
  const flatRows = useMemo(
    () => (groups ? groups.flatMap((g) => g.rows) : rows),
    [groups, rows],
  );

  const interactive = Boolean(onRowClick);
  const showChevron = interactive && rowAffordance === "chevron";
  // A row that holds its own controls (actions/links/select/caps) can't also be
  // a `role="button"` (a button may not contain interactive descendants); it
  // keeps the click as a mouse shortcut, and the inner control is the keyboard path.
  const rowsContainControls = columns.some((c) => c.interactive);

  const effectiveColumns = useMemo<DataTableColumn<T>[]>(() => {
    if (!showChevron) return columns;
    return [
      ...columns,
      {
        key: CHEVRON_COLUMN_KEY,
        header: "",
        align: "right",
        nowrap: true,
        fit: true,
        sortable: false,
        renderCell: (row) =>
          (isRowInteractive?.(row) ?? true) ? (
            <span className="sui-datatable__chevron" aria-hidden>
              <Icon name="chevron-right" size={16} />
            </span>
          ) : null,
      },
    ];
  }, [columns, showChevron, isRowInteractive]);

  const columnsWithMeta = useMemo(
    () =>
      effectiveColumns.map((c) => {
        // A blank header (trailing affordance/action columns) still needs an
        // accessible name for assistive tech.
        const srHeader = c.header
          ? undefined
          : c.key === CHEVRON_COLUMN_KEY
            ? t("common.open", "Open")
            : t("common.actions", "Actions");
        const meta: ColumnMeta = {
          align: c.align,
          nowrap: c.nowrap,
          fit: c.fit,
          srHeader,
        };
        return { column: c, meta };
      }),
    [effectiveColumns, t],
  );

  const sortedFlatRows = useMemo(() => {
    if (!sorting) return flatRows;
    const column = effectiveColumns.find((c) => c.key === sorting.key);
    if (!column?.sortable || !column.sortValue) return flatRows;
    const sortValue = column.sortValue;
    const kind = column.sortFn ?? "basic";
    return flatRows
      .map((row, index) => ({ row, index, value: sortValue(row) }))
      .sort((x, y) => {
        const aUndefined = x.value === undefined;
        const bUndefined = y.value === undefined;
        if (aUndefined || bUndefined) {
          if (aUndefined && bUndefined) return x.index - y.index;
          // sortUndefined: "last" — undefined sinks in both directions.
          return aUndefined ? 1 : -1;
        }
        const compared = compareSortValues(x.value, y.value, kind);
        if (compared !== 0) return sorting.desc ? -compared : compared;
        return x.index - y.index;
      })
      .map((entry) => entry.row);
  }, [flatRows, sorting, effectiveColumns]);

  // Shared row wiring so grouped rows behave like flat ones (interactivity +
  // the affordance column) instead of being a second-class path.
  const rowProps: RowPropsFn<T> = (original, muted) => {
    const rowInteractive =
      interactive && (isRowInteractive?.(original) ?? true);
    // A row that owns the whole interaction takes the button role + keyboard
    // handling; a row with its own controls keeps just the mouse click.
    const asButton = rowInteractive && !rowsContainControls;
    return {
      className: [
        "sui-datatable__row",
        rowInteractive ? "sui-datatable__row--interactive" : "",
        muted ? "sui-datatable__row--muted" : "",
      ]
        .filter(Boolean)
        .join(" "),
      onClick: rowInteractive ? () => onRowClick?.(original) : undefined,
      tabIndex: asButton ? 0 : undefined,
      role: asButton ? ("button" as const) : undefined,
      onKeyDown: asButton
        ? (e: KeyboardEvent<HTMLTableRowElement>) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onRowClick?.(original);
            }
          }
        : undefined,
    };
  };

  return (
    <div className={`sui-datatable sui-datatable--${variant}`}>
      <div className="sui-datatable__frame">
        <DataTableToolbar toolbar={toolbar} />
        <div className="sui-datatable__scroll">
          <table className="sui-datatable__table">
            <DataTableCaption caption={caption} />
            <DataTableHead
              columns={columnsWithMeta}
              sorting={sorting}
              onToggleSort={toggleSort}
            />
            <tbody>
              <BodyRows
                columns={effectiveColumns}
                sortedRows={sortedFlatRows}
                groups={groups}
                loading={loading}
                skeletonRows={skeletonRows}
                error={error}
                empty={empty}
                rowKey={rowKey}
                rowProps={rowProps}
                openGroups={openGroups}
                onToggleGroup={toggleGroup}
                collapseLabels={resolvedCollapseLabels}
              />
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function DataTableToolbar({ toolbar }: { toolbar: ReactNode }) {
  if (!toolbar) return null;
  return <div className="sui-datatable__toolbar">{toolbar}</div>;
}

function DataTableCaption({ caption }: { caption?: string }) {
  if (!caption) return null;
  return <caption className="sui-datatable__caption">{caption}</caption>;
}

function DataTableHead<T>({
  columns,
  sorting,
  onToggleSort,
}: {
  columns: { column: DataTableColumn<T>; meta: ColumnMeta }[];
  sorting: SortState;
  onToggleSort: (key: string) => void;
}) {
  return (
    <thead>
      <tr>
        {columns.map(({ column, meta }) => (
          <HeaderCell
            key={column.key}
            column={column}
            meta={meta}
            sorted={
              sorting?.key === column.key
                ? sorting.desc
                  ? "desc"
                  : "asc"
                : false
            }
            onToggleSort={onToggleSort}
          />
        ))}
      </tr>
    </thead>
  );
}

function HeaderCell<T>({
  column,
  meta,
  sorted,
  onToggleSort,
}: {
  column: DataTableColumn<T>;
  meta: ColumnMeta;
  sorted: false | "asc" | "desc";
  onToggleSort: (key: string) => void;
}) {
  const canSort = Boolean(column.sortable && column.sortValue);
  return (
    <th
      scope="col"
      className={headerClass(meta.align, meta.fit)}
      aria-sort={
        canSort
          ? sorted
            ? sorted === "asc"
              ? "ascending"
              : "descending"
            : "none"
          : undefined
      }
    >
      <HeaderContent
        column={column}
        meta={meta}
        canSort={canSort}
        sorted={sorted}
        onToggleSort={onToggleSort}
      />
    </th>
  );
}

function HeaderContent<T>({
  column,
  meta,
  canSort,
  sorted,
  onToggleSort,
}: {
  column: DataTableColumn<T>;
  meta: ColumnMeta;
  canSort: boolean;
  sorted: false | "asc" | "desc";
  onToggleSort: (key: string) => void;
}) {
  const label = column.header;
  if (canSort) {
    return (
      <button
        type="button"
        className="sui-datatable__sort"
        onClick={() => onToggleSort(column.key)}
      >
        {label}
        <span
          className={`sui-datatable__sort-icon sui-datatable__sort-icon--${sorted || "none"}`}
        >
          <SortGlyph />
        </span>
      </button>
    );
  }
  if (meta.srHeader) {
    return <span className="sui-datatable__th-sr">{meta.srHeader}</span>;
  }
  return label;
}

interface BodyRowsProps<T> {
  columns: DataTableColumn<T>[];
  sortedRows: T[];
  groups?: DataTableGroup<T>[];
  loading: boolean;
  skeletonRows: number;
  error?: ReactNode;
  empty?: ReactNode;
  rowKey: (row: T) => string;
  rowProps: RowPropsFn<T>;
  openGroups: Set<string>;
  onToggleGroup: (key: string) => void;
  collapseLabels: CollapseLabels;
}

function BodyRows<T>({
  columns,
  sortedRows,
  groups,
  loading,
  skeletonRows,
  error,
  empty,
  rowKey,
  rowProps,
  openGroups,
  onToggleGroup,
  collapseLabels,
}: BodyRowsProps<T>) {
  // No rows at all - covers a grouped table whose groups are all empty (or an
  // empty groups list), which would otherwise render a header-only table.
  const noRows = groups
    ? groups.every((g) => g.rows.length === 0)
    : sortedRows.length === 0;

  if (loading) return <SkeletonRows count={skeletonRows} columns={columns} />;
  if (error != null)
    return <ErrorRow error={error} colCount={columns.length} />;
  if (noRows) return <EmptyRow empty={empty} colCount={columns.length} />;
  if (groups) {
    return (
      <>
        {groups.map((group) => (
          <GroupSection
            key={group.key}
            group={group}
            open={openGroups.has(group.key)}
            onToggle={() => onToggleGroup(group.key)}
            columns={columns}
            rowKey={rowKey}
            rowProps={rowProps}
            collapseLabels={collapseLabels}
          />
        ))}
      </>
    );
  }
  return (
    <FlatRows
      rows={sortedRows}
      columns={columns}
      rowKey={rowKey}
      rowProps={rowProps}
    />
  );
}

function SkeletonRows<T>({
  count,
  columns,
}: {
  count: number;
  columns: DataTableColumn<T>[];
}) {
  return (
    <>
      {Array.from({ length: count }).map((_, r) => (
        <tr key={`skeleton-${r}`} className="sui-datatable__row">
          {columns.map((c) => (
            <td key={c.key} className={cellClass(c.align, c.nowrap, c.fit)}>
              <Skeleton
                height="0.75rem"
                width={c.align === "right" || c.fit ? "40%" : "70%"}
              />
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}

function ErrorRow({ error, colCount }: { error: ReactNode; colCount: number }) {
  return (
    <tr>
      <td
        className="sui-datatable__state sui-datatable__state--error"
        colSpan={colCount}
        role="alert"
      >
        {error}
      </td>
    </tr>
  );
}

function EmptyRow({ empty, colCount }: { empty: ReactNode; colCount: number }) {
  const { t } = useTranslation();
  const isNode = typeof empty === "object" && empty !== null;
  return (
    <tr>
      <td
        className={
          isNode
            ? "sui-datatable__state sui-datatable__state--node"
            : "sui-datatable__state"
        }
        colSpan={colCount}
      >
        {empty ?? t("common.noData", "No data")}
      </td>
    </tr>
  );
}

interface GroupSectionProps<T> {
  group: DataTableGroup<T>;
  open: boolean;
  onToggle: () => void;
  columns: DataTableColumn<T>[];
  rowKey: (row: T) => string;
  rowProps: RowPropsFn<T>;
  collapseLabels: CollapseLabels;
}

function GroupSection<T>({
  group,
  open,
  onToggle,
  columns,
  rowKey,
  rowProps,
  collapseLabels,
}: GroupSectionProps<T>) {
  const limit = group.collapseAfter ?? Infinity;
  const overflow = group.rows.length > limit;
  const shown = overflow && !open ? group.rows.slice(0, limit) : group.rows;
  return (
    <>
      <GroupHeaderRow group={group} colCount={columns.length} />
      {shown.map((row) => (
        <tr
          key={rowKey(row)}
          data-row-key={rowKey(row)}
          {...rowProps(row, group.muted)}
        >
          {columns.map((c) => (
            <td key={c.key} className={cellClass(c.align, c.nowrap, c.fit)}>
              {c.renderCell(row)}
            </td>
          ))}
        </tr>
      ))}
      <GroupToggleRow
        overflow={overflow}
        open={open}
        total={group.rows.length}
        colCount={columns.length}
        labels={collapseLabels}
        onToggle={onToggle}
      />
    </>
  );
}

function GroupHeaderRow<T>({
  group,
  colCount,
}: {
  group: DataTableGroup<T>;
  colCount: number;
}) {
  return (
    <tr className="sui-datatable__group">
      <td colSpan={colCount} className="sui-datatable__group-cell">
        <div className="sui-datatable__group-head">
          <div className="sui-datatable__group-title">
            <strong>{group.title}</strong>
            <GroupMeta meta={group.meta} />
          </div>
          <GroupActions actions={group.actions} />
        </div>
      </td>
    </tr>
  );
}

function GroupMeta({ meta }: { meta?: string }) {
  if (!meta) return null;
  return <span className="sui-datatable__group-meta">{meta}</span>;
}

function GroupActions({ actions }: { actions?: CellAction[] }) {
  if (!actions || actions.length === 0) return null;
  return renderCellActions(actions);
}

interface GroupToggleRowProps {
  overflow: boolean;
  open: boolean;
  total: number;
  colCount: number;
  labels: CollapseLabels;
  onToggle: () => void;
}

function GroupToggleRow({
  overflow,
  open,
  total,
  colCount,
  labels,
  onToggle,
}: GroupToggleRowProps) {
  if (!overflow) return null;
  return (
    <tr>
      <td colSpan={colCount} className="sui-datatable__group-more">
        <button
          type="button"
          className="sui-datatable__show-all"
          onClick={onToggle}
        >
          {open ? labels.showLess : labels.showAll(total)}
        </button>
      </td>
    </tr>
  );
}

function FlatRows<T>({
  rows,
  columns,
  rowKey,
  rowProps,
}: {
  rows: T[];
  columns: DataTableColumn<T>[];
  rowKey: (row: T) => string;
  rowProps: RowPropsFn<T>;
}) {
  return (
    <>
      {rows.map((row) => (
        <tr key={rowKey(row)} data-row-key={rowKey(row)} {...rowProps(row)}>
          {columns.map((c) => (
            <td key={c.key} className={cellClass(c.align, c.nowrap, c.fit)}>
              {c.renderCell(row)}
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}

function cellClass(
  align: "left" | "right",
  nowrap: boolean,
  fit: boolean,
): string {
  return [
    "sui-datatable__td",
    `sui-datatable__td--${align}`,
    nowrap ? "sui-datatable__td--nowrap" : "",
    fit ? "sui-datatable__td--fit" : "",
  ]
    .filter(Boolean)
    .join(" ");
}

function headerClass(align: "left" | "right", fit: boolean): string {
  return [
    "sui-datatable__th",
    `sui-datatable__th--${align}`,
    fit ? "sui-datatable__th--fit" : "",
  ]
    .filter(Boolean)
    .join(" ");
}
