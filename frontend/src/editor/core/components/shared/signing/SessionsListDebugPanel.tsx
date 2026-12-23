import { SegmentedControl } from "@editor/ui/SegmentedControl";
import type { SigningItem } from "@editor/utils/signingItems";
import {
  DebugRow,
  SigningDebugPanel,
} from "@editor/components/shared/signing/SigningDebugPanel";

export type ListPreset = "real" | "sample" | "empty";

const day = 86_400_000;
const at = (days: number) => new Date(Date.now() + days * day).toISOString();

/** One session or request in each state the list can show. */
export const SAMPLE_SESSIONS: (SigningItem & { unread?: boolean })[] = [
  {
    kind: "request",
    sessionId: "sample-needs-you",
    documentName: "Supplier agreement.pdf",
    ownerUsername: "priya",
    createdAt: at(-1),
    dueDate: at(2),
    myStatus: "VIEWED",
    unread: true,
  },
  {
    kind: "session",
    sessionId: "sample-waiting",
    documentName: "Office lease renewal.pdf",
    createdAt: at(-3),
    dueDate: at(9),
    participantCount: 3,
    signedCount: 1,
    finalized: false,
  },
  {
    kind: "session",
    sessionId: "sample-ready",
    documentName: "Board minutes March.pdf",
    createdAt: at(-6),
    participantCount: 2,
    signedCount: 2,
    finalized: false,
  },
  {
    kind: "request",
    sessionId: "sample-overdue",
    documentName: "Expense policy.pdf",
    ownerUsername: "marcus",
    createdAt: at(-12),
    dueDate: at(-2),
    myStatus: "PENDING",
  },
  {
    kind: "request",
    sessionId: "sample-signed",
    documentName: "NDA - Northwind.pdf",
    ownerUsername: "jordan",
    createdAt: at(-4),
    dueDate: at(30),
    myStatus: "SIGNED",
  },
  {
    kind: "session",
    sessionId: "sample-final",
    documentName: "Employment contract.pdf",
    createdAt: at(-20),
    participantCount: 2,
    signedCount: 2,
    finalized: true,
  },
  {
    kind: "request",
    sessionId: "sample-declined",
    documentName: "Vendor quote.pdf",
    ownerUsername: "sam",
    createdAt: at(-15),
    dueDate: "",
    myStatus: "DECLINED",
  },
  {
    kind: "request",
    sessionId: "sample-expired",
    documentName: "Event waiver.pdf",
    ownerUsername: "priya",
    createdAt: at(-40),
    dueDate: at(-25),
    myStatus: "PENDING",
    accessExpired: true,
  },
];

/** Development-only switch between the real list, sample sessions in every state, and an empty list. */
export function SessionsListDebugPanel({
  preset,
  onChange,
}: {
  preset: ListPreset;
  onChange: (next: ListPreset) => void;
}) {
  return (
    <SigningDebugPanel
      title="List states"
      overridden={preset !== "real"}
      onReset={() => onChange("real")}
    >
      <DebugRow label="Sessions">
        <SegmentedControl<ListPreset>
          size="xs"
          fullWidth
          value={preset}
          onChange={onChange}
          options={[
            { value: "real", label: "Real" },
            { value: "sample", label: "Every state" },
            { value: "empty", label: "Empty" },
          ]}
        />
      </DebugRow>
    </SigningDebugPanel>
  );
}
