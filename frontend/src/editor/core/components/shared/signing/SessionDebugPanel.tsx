import { SegmentedControl } from "@editor/ui/SegmentedControl";
import { ToggleSwitch } from "@editor/ui/ToggleSwitch";
import type {
  ParticipantInfo,
  SessionDetail,
} from "@editor/types/signingSession";
import {
  DEFAULT_OPTIONS,
  RECIPIENT_COLORS,
  type RequestRecipient,
  type SigningRequirements,
} from "@editor/utils/signingRequirements";
import {
  DebugRow,
  SigningDebugPanel,
} from "@editor/components/shared/signing/SigningDebugPanel";

type Progress = "none" | "some" | "all" | "declined";
type Asks = "unknown" | "sign" | "mixed";

const STATUSES: Record<Progress, (index: number) => ParticipantInfo["status"]> =
  {
    none: (i) => (i === 0 ? "VIEWED" : "PENDING"),
    some: (i) => (i === 0 ? "SIGNED" : "PENDING"),
    all: () => "SIGNED",
    declined: (i) => (i === 0 ? "SIGNED" : i === 1 ? "DECLINED" : "PENDING"),
  };

const progressOf = (participants: ParticipantInfo[]): Progress => {
  const statuses = participants.map((p) => p.status);
  if (statuses.includes("DECLINED")) return "declined";
  if (statuses.every((s) => s === "SIGNED")) return "all";
  return statuses.includes("SIGNED") ? "some" : "none";
};

/** Recipients matching the session's people, all signing or with a spread of asks. */
function requirementsFor(
  session: SessionDetail,
  asks: Asks,
  base: SigningRequirements | null,
): SigningRequirements | null {
  if (asks === "unknown") return null;
  const recipients: RequestRecipient[] = session.participants.map((p, i) => ({
    key: `debug-${p.id}`,
    label: p.name,
    userId: p.userId,
    email: p.email,
    role: asks === "mixed" && i === 1 ? "approver" : "signer",
    level: asks === "mixed" && i === 0 ? "both" : "drawn",
    color: RECIPIENT_COLORS[i % RECIPIENT_COLORS.length],
  }));
  if (asks === "mixed" && session.participants.length > 2) {
    recipients[recipients.length - 1].role = "copy";
  }
  return {
    ordered: base?.ordered ?? false,
    options: base?.options ?? { ...DEFAULT_OPTIONS, consent: false },
    recipients,
    fields:
      asks === "mixed"
        ? ["signature", "initials"].map((kind, i) => ({
            id: `debug-box-${i}`,
            recipientKey: recipients[0].key,
            kind: kind as "signature" | "initials",
            pageIndex: 0,
            x: 0.1 + i * 0.4,
            y: 0.8,
            width: 0.3,
            height: 0.07,
          }))
        : [],
  };
}

const asksOf = (requirements: SigningRequirements | null): Asks =>
  !requirements
    ? "unknown"
    : requirements.recipients.some((r) => r.role !== "signer") ||
        requirements.fields.length > 0
      ? "mixed"
      : "sign";

interface SessionDebugPanelProps {
  session: SessionDetail;
  requirements: SigningRequirements | null;
  expired: boolean;
  overridden: boolean;
  onSessionChange: (next: SessionDetail) => void;
  onRequirementsChange: (next: SigningRequirements | null) => void;
  onExpiredChange: (next: boolean) => void;
  onReset: () => void;
}

/** Development-only switches for walking the owner's session view through every state. */
export function SessionDebugPanel({
  session,
  requirements,
  expired,
  overridden,
  onSessionChange,
  onRequirementsChange,
  onExpiredChange,
  onReset,
}: SessionDebugPanelProps) {
  // Settings switches need a request to hang off, so they make one if there isn't any.
  const withRequirements = (
    patch: (current: SigningRequirements) => SigningRequirements,
  ) =>
    onRequirementsChange(
      patch(requirements ?? requirementsFor(session, "sign", null)!),
    );
  const setOption = (option: Partial<SigningRequirements["options"]>) =>
    withRequirements((r) => ({ ...r, options: { ...r.options, ...option } }));

  return (
    <SigningDebugPanel
      title="Session states"
      overridden={overridden}
      onReset={onReset}
    >
      <DebugRow label="Progress">
        <SegmentedControl<Progress>
          size="xs"
          fullWidth
          value={progressOf(session.participants)}
          onChange={(progress) =>
            onSessionChange({
              ...session,
              participants: session.participants.map((p, i) => ({
                ...p,
                status: STATUSES[progress](i),
              })),
            })
          }
          options={[
            { value: "none", label: "None" },
            { value: "some", label: "Some" },
            { value: "all", label: "All" },
            { value: "declined", label: "Declined" },
          ]}
        />
      </DebugRow>
      <DebugRow label="What was asked">
        <SegmentedControl<Asks>
          size="xs"
          fullWidth
          value={asksOf(requirements)}
          onChange={(asks) =>
            onRequirementsChange(requirementsFor(session, asks, requirements))
          }
          options={[
            { value: "unknown", label: "Not known" },
            { value: "sign", label: "All sign" },
            { value: "mixed", label: "Mixed" },
          ]}
        />
      </DebugRow>
      <div className="signing-debug__switches">
        <ToggleSwitch
          size="sm"
          label="Finalized"
          checked={session.finalized}
          onChange={(finalized) => onSessionChange({ ...session, finalized })}
        />
        <ToggleSwitch
          size="sm"
          label="In order"
          checked={Boolean(requirements?.ordered)}
          onChange={(ordered) => withRequirements((r) => ({ ...r, ordered }))}
        />
        <ToggleSwitch
          size="sm"
          label="Expired"
          checked={expired}
          onChange={onExpiredChange}
        />
        <ToggleSwitch
          size="sm"
          label="Reminders"
          checked={Boolean(requirements?.options.reminderDays)}
          onChange={(on) => setOption({ reminderDays: on ? 3 : null })}
        />
        <ToggleSwitch
          size="sm"
          label="Access code"
          checked={Boolean(requirements?.options.accessCode)}
          onChange={(accessCode) => setOption({ accessCode })}
        />
        <ToggleSwitch
          size="sm"
          label="Consent"
          checked={Boolean(requirements?.options.consent)}
          onChange={(consent) => setOption({ consent })}
        />
      </div>
    </SigningDebugPanel>
  );
}
