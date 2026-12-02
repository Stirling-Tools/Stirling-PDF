import { Icon, type IconName } from "@editor/ui/Icon";
import type {
  UiActionReport,
  UiActionStatus,
} from "@editor/components/chat/uiActions/uiActionTypes";
import "@editor/components/chat/uiActions/uiActionChips.css";

const STATUS_ICON: Record<UiActionStatus, IconName> = {
  running: "sparkles",
  done: "check",
  failed: "x",
  skipped: "minus",
};

/** The steps the assistant took on screen, under its reply. */
export function UiActionChips({ reports }: { reports: UiActionReport[] }) {
  return (
    <ol className="ui-action-chips">
      {reports.map((report, index) => (
        <li
          key={index}
          className={`ui-action-chip ui-action-chip--${report.status}`}
          style={{ animationDelay: `${index * 90}ms` }}
        >
          <Icon name={STATUS_ICON[report.status]} size={12} />
          <span>{report.label}</span>
        </li>
      ))}
    </ol>
  );
}
