import { useState } from "react";
import { showSigningDebug } from "@editor/components/shared/signing/SigningDebugPanel";
import { useTranslation } from "react-i18next";
import { Button } from "@editor/ui/Button";
import { DataTable, column } from "@editor/ui/DataTable";
import {
  DataTableFilterBar,
  useDataTableFilters,
} from "@editor/ui/DataTableFilterBar";
import { Icon } from "@editor/ui/Icon";
import { Input } from "@editor/ui/Input";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";
import { SegmentedControl } from "@editor/ui/SegmentedControl";
import type { StatusTone } from "@editor/ui/StatusBadge";
import {
  isSigningItemClosed,
  canReceiveSigningActivity,
  needsSignature,
  type SigningItem,
} from "@editor/utils/signingItems";
import { signingStatus } from "@editor/utils/signingStatus";
import {
  SAMPLE_SESSIONS,
  SessionsListDebugPanel,
  type ListPreset,
} from "@editor/components/shared/signing/SessionsListDebugPanel";

type SessionRow = SigningItem & { unread?: boolean };

interface SigningSessionsTableProps {
  items: SessionRow[];
  loading: boolean;
  onOpen: (item: SigningItem) => void;
  /** Opens a sample session's page with sample data, in development. */
  onOpenSample?: (item: SigningItem) => void;
  onRefresh: () => void;
  onCreate: () => void;
}

function statusKey(item: SigningItem): string {
  if (item.kind === "request" && item.accessExpired) return "expired";
  if (item.finalized) return "finalized";
  if (needsSignature(item)) return "needsYou";
  if (item.kind === "request") {
    if (item.myStatus === "DECLINED") return "declined";
    if (item.closed) return "closed";
    if (item.myStatus === "SIGNED") return "signed";
  }
  if (isSigningItemClosed(item)) return "closed";
  if (
    item.kind === "session" &&
    item.participantCount > 0 &&
    item.signedCount === item.participantCount
  )
    return "ready";
  return "awaiting";
}

const statusTones: Record<string, StatusTone> = {
  green: "success",
  blue: "info",
  red: "danger",
  yellow: "warning",
  orange: "warning",
};

/** Keep mounted while opening a session so search, facets and column sorting survive return navigation. */
export function SigningSessionsTable({
  items: realItems,
  loading,
  onOpen,
  onOpenSample,
  onRefresh,
  onCreate,
}: SigningSessionsTableProps) {
  const { t } = useTranslation();
  const [tab, setTab] = useState("active");
  const [preset, setPreset] = useState<ListPreset>("real");
  const items =
    preset === "sample" ? SAMPLE_SESSIONS : preset === "empty" ? [] : realItems;
  const statusLabels: Record<string, string> = {
    expired: t("signingDetail.statusExpired", "Expired"),
    closed: t("signMenu.closedStatus", "Closed"),
    needsYou: t("signWorkspace.needsYou", "Needs your signature"),
    signed: t("sharedSign.filterSigned", "Signed"),
    declined: t("sharedSign.filterDeclined", "Declined"),
    finalized: t("certSign.finalized", "Finalized"),
    ready: t("certSign.readyToFinalize", "Ready to finalize"),
    awaiting: t("signWorkspace.waitingForOthers", "Waiting for others"),
  };
  const dueLabels: Record<string, string> = {
    overdue: t("sharedSign.filterOverdue", "Overdue"),
    upcoming: t("signWorkspace.upcoming", "Upcoming"),
    none: t("signWorkspace.noDueDate", "No due date"),
  };
  // Due dates read like the rest of signing: how long is left, not a bare date.
  const dueIn = (value: number) => {
    const days = Math.ceil((value - Date.now()) / 86_400_000);
    if (days < 0) return t("signWorkspace.overdue", "Overdue");
    if (days === 0) return t("signWorkspace.dueToday", "Today");
    if (days === 1) return t("signWorkspace.dueTomorrow", "Tomorrow");
    if (days <= 14)
      return t("signWorkspace.dueInDays", "In {{count}} days", {
        count: days,
      });
    return new Date(value).toLocaleDateString();
  };
  const owner = (item: SigningItem) =>
    item.kind === "session"
      ? t("signWorkspace.you", "You")
      : item.ownerUsername;
  const rows = items.filter((item) =>
    tab === "unread"
      ? item.unread && canReceiveSigningActivity(item)
      : isSigningItemClosed(item) === (tab === "closed"),
  );
  const filters = useDataTableFilters({
    rows,
    searchText: (item) => `${item.documentName} ${owner(item)}`,
    searchPlaceholder: t("signWorkspace.search", "Search documents or people"),
    facets: [
      {
        key: "owner",
        label: t("signWorkspace.owner", "Owner"),
        getValue: (item) =>
          item.kind === "session" ? "mine" : `user:${item.ownerUsername}`,
        formatValue: (value) =>
          value === "mine" ? t("signWorkspace.you", "You") : value.slice(5),
        privateContent: true,
      },
      {
        key: "status",
        label: t("signWorkspace.status", "Status"),
        getValue: statusKey,
        formatValue: (value) => statusLabels[value],
      },
      ...(tab !== "closed"
        ? [
            {
              key: "due",
              label: t("signWorkspace.dueDate", "Due date"),
              getValue: (item: SigningItem) =>
                !item.dueDate
                  ? "none"
                  : Date.parse(item.dueDate) < Date.now()
                    ? "overdue"
                    : "upcoming",
              formatValue: (value: string) => dueLabels[value],
            },
          ]
        : []),
    ],
  });
  const columnsFor = (received: boolean, createdHeader: string) => [
    column.entity<SessionRow>({
      key: "document",
      header: t("signWorkspace.document", "Document"),
      sortable: true,
      privateContent: true,
      primary: (item) => item.documentName,
      icon: () => <Icon name="file-text" size={18} />,
      unreadLabel: (item) =>
        item.unread
          ? t(
              "signMenu.newActivity",
              "New activity since you last viewed this session",
            )
          : undefined,
    }),
    ...(received
      ? [
          column.text<SigningItem>({
            key: "owner",
            header: t("signWorkspace.from", "From"),
            sortable: true,
            privateContent: true,
            get: owner,
          }),
        ]
      : []),
    column.badge<SigningItem>({
      key: "status",
      header: t("signWorkspace.status", "Status"),
      sortable: true,
      sortBy: (item) => statusLabels[statusKey(item)],
      get: (item) => {
        const status = signingStatus(item, t);
        if (item.kind === "session") {
          const key = statusKey(item);
          return {
            // Same tones as the session page: open is blue, done is green.
            tone:
              key === "ready" || key === "finalized"
                ? "success"
                : key === "closed"
                  ? "neutral"
                  : "info",
            label: statusLabels[statusKey(item)],
            progress:
              item.participantCount > 0
                ? {
                    value: item.signedCount / item.participantCount,
                    label: t(
                      "signingDetail.signedOfTotal",
                      "{{signed}} of {{total}} signed",
                      {
                        signed: item.signedCount,
                        total: item.participantCount,
                      },
                    ),
                  }
                : undefined,
          };
        }
        return needsSignature(item)
          ? { tone: "warning", label: statusLabels.needsYou }
          : {
              tone: statusTones[status.color] ?? "neutral",
              label: status.label,
            };
      },
    }),
    column.number<SigningItem>({
      key: "created",
      header: createdHeader,
      sortable: true,
      get: (item) => Date.parse(item.createdAt),
      format: (value) => new Date(value).toLocaleDateString(),
    }),
    column.number<SigningItem>({
      key: "due",
      header: t("signWorkspace.dueDate", "Due date"),
      sortable: true,
      get: (item) => (item.dueDate ? Date.parse(item.dueDate) : undefined),
      format: dueIn,
      placeholder: t("signWorkspace.noDueDateShort", "None"),
    }),
  ];

  return (
    <div className="signing-workspace__content">
      <div className="signing-workspace__list-heading">
        <Input
          className={`signing-workspace__search ${privateContentClassName}`}
          inputSize="sm"
          leadingIcon={<Icon name="search" size={16} />}
          value={filters.filterBar.search?.value ?? ""}
          onChange={(event) =>
            filters.filterBar.search?.onChange(event.target.value)
          }
          placeholder={t("signWorkspace.search", "Search documents or people")}
          aria-label={t("signWorkspace.search", "Search documents or people")}
        />
        <div className="signing-workspace__list-action">
          <Button
            leftSection={<Icon name="plus" size={18} />}
            onClick={onCreate}
          >
            {t("signMenu.request", "Request signatures")}
          </Button>
        </div>
      </div>
      <div className="signing-workspace__table-controls">
        <SegmentedControl
          ariaLabel={t("signMenu.sessionFilter", "Session views")}
          value={tab}
          onChange={(value) => {
            setTab(value);
            filters.filterBar.onClearAll();
          }}
          options={[
            {
              value: "active",
              label: t("sharedSign.tab.active", "Active"),
            },
            { value: "unread", label: t("signMenu.unreadTab", "Unread") },
            {
              value: "closed",
              label: t("signMenu.completedTab", "Completed"),
            },
          ]}
        />
        <DataTableFilterBar
          {...filters.filterBar}
          search={undefined}
          trailing={
            <Button
              variant="quiet"
              aria-label={t("signWorkspace.refresh", "Refresh sessions")}
              title={t("signWorkspace.refresh", "Refresh sessions")}
              onClick={onRefresh}
              disabled={loading}
              leftSection={<Icon name="refresh-cw" size={18} />}
            />
          }
        />
      </div>
      {rows.length === 0 && tab === "active" ? (
        <div className="signing-workspace__list-empty">
          <span
            className="signing-workspace__list-empty-icon"
            aria-hidden="true"
          >
            <Icon name="pen-tool" size={32} />
          </span>
          <h3>{t("signWorkspace.emptyTitle", "No signing sessions yet")}</h3>
          <p>
            {t(
              "signWorkspace.emptyBody",
              "Requests you send, and requests sent to you, show up here.",
            )}
          </p>
          <Button
            leftSection={<Icon name="plus" size={18} />}
            onClick={onCreate}
          >
            {t("signMenu.request", "Request signatures")}
          </Button>
        </div>
      ) : (
        [
          {
            key: "received",
            title: t("signWorkspace.sentToYou", "Sent to you"),
            created: t("signWorkspace.received", "Received"),
            none: t("signWorkspace.noneReceived", "Nothing sent to you here."),
          },
          {
            key: "sent",
            title: t("signWorkspace.sentByYou", "Sent by you"),
            created: t("signWorkspace.sent", "Sent"),
            none: t("signWorkspace.noneSent", "Nothing you've sent here."),
          },
        ].map((group) => {
          const received = group.key === "received";
          const groupRows = filters.rows.filter(
            (item) => (item.kind === "request") === received,
          );
          return (
            <section
              key={group.key}
              className="signing-workspace__group"
              aria-labelledby={`signing-group-${group.key}`}
            >
              <h2 id={`signing-group-${group.key}`}>
                {group.title}
                <span>{groupRows.length}</span>
              </h2>
              <DataTable
                variant="comfortable"
                columns={columnsFor(received, group.created)}
                rows={groupRows}
                rowKey={(item) => `${item.kind}:${item.sessionId}`}
                onRowClick={
                  preset === "real" ? onOpen : (item) => onOpenSample?.(item)
                }
                rowAffordance="chevron"
                defaultSort={{ key: "created", direction: "desc" }}
                loading={loading && items.length === 0}
                empty={
                  rows.length > 0 &&
                  groupRows.length === 0 &&
                  filters.rows.length < rows.length
                    ? t(
                        "signWorkspace.noMatches",
                        "No sessions match your search or filter.",
                      )
                    : tab === "unread"
                      ? t("signMenu.noUnread", "You're all caught up")
                      : group.none
                }
              />
            </section>
          );
        })
      )}
      {showSigningDebug() && (
        <SessionsListDebugPanel preset={preset} onChange={setPreset} />
      )}
    </div>
  );
}
