import { useState } from "react";
import { Button } from "@editor/ui/Button";
import { Icon } from "@editor/ui/Icon";
import { SegmentedControl } from "@editor/ui/SegmentedControl";
import { ToggleSwitch } from "@editor/ui/ToggleSwitch";
import type {
  FieldKind,
  MyRequirements,
  RecipientRole,
  RequestField,
  SignatureLevel,
} from "@editor/utils/signingRequirements";
import "@editor/components/shared/signing/SignerDebugPanel.css";

/** Server-side request states the signer can land in. */
export type DebugStatus = "live" | "submitted" | "declined" | "finalized";

type BoxPreset = "none" | "signature" | "both";
type FieldPreset = "none" | "auto" | "text";

const field = (
  kind: FieldKind,
  x: number,
  y: number,
  width: number,
  height: number,
): RequestField => ({
  id: `debug-${kind}`,
  recipientKey: "debug",
  kind,
  pageIndex: 0,
  x,
  y,
  width,
  height,
});

const BOXES: Record<BoxPreset, RequestField[] | null> = {
  none: null,
  signature: [field("signature", 0.55, 0.8, 0.3, 0.07)],
  both: [
    field("signature", 0.55, 0.8, 0.3, 0.07),
    field("initials", 0.1, 0.8, 0.12, 0.06),
  ],
};

const FIELDS: Record<FieldPreset, RequestField[]> = {
  none: [],
  auto: [
    field("date", 0.55, 0.88, 0.2, 0.03),
    field("name", 0.1, 0.88, 0.3, 0.03),
  ],
  text: [
    field("date", 0.55, 0.88, 0.2, 0.03),
    field("name", 0.1, 0.88, 0.3, 0.03),
    field("text", 0.1, 0.7, 0.4, 0.03),
  ],
};

const boxPreset = (boxes: RequestField[] | null): BoxPreset =>
  !boxes ? "none" : boxes.length > 1 ? "both" : "signature";
const fieldPreset = (fields: RequestField[]): FieldPreset =>
  fields.some((f) => f.kind === "text")
    ? "text"
    : fields.length > 0
      ? "auto"
      : "none";

interface SignerDebugPanelProps {
  requirements: MyRequirements;
  status: DebugStatus;
  overridden: boolean;
  onChange: (next: MyRequirements) => void;
  onStatusChange: (next: DebugStatus) => void;
  onReset: () => void;
}

/** Development-only switches for walking the signer's view through every state a request can put it in. */
export function SignerDebugPanel({
  requirements,
  status,
  overridden,
  onChange,
  onStatusChange,
  onReset,
}: SignerDebugPanelProps) {
  const [open, setOpen] = useState(false);
  const set = (patch: Partial<MyRequirements>) =>
    onChange({ ...requirements, ...patch });

  if (!open) {
    return (
      <button
        type="button"
        className="signer-debug__toggle"
        data-overridden={overridden || undefined}
        onClick={() => setOpen(true)}
      >
        <Icon name="bug" size={16} />
        Signer states
      </button>
    );
  }

  return (
    <section className="signer-debug" aria-label="Signer states">
      <header className="signer-debug__header">
        <Icon name="bug" size={16} />
        <h2>Signer states</h2>
        <button
          type="button"
          className="signer-debug__close"
          aria-label="Close"
          onClick={() => setOpen(false)}
        >
          <Icon name="x" size={16} />
        </button>
      </header>
      <p className="signer-debug__note">
        {overridden
          ? "Showing these switches, not what the sender set."
          : "Showing what the sender set. Change anything to override it."}
      </p>
      <Row label="Request">
        <SegmentedControl<DebugStatus>
          size="xs"
          fullWidth
          value={status}
          onChange={onStatusChange}
          options={[
            { value: "live", label: "Open" },
            { value: "submitted", label: "Signed" },
            { value: "declined", label: "Declined" },
            { value: "finalized", label: "Final" },
          ]}
        />
      </Row>
      <Row label="Role">
        <SegmentedControl<RecipientRole>
          size="xs"
          fullWidth
          value={requirements.role}
          onChange={(role) => set({ role })}
          options={[
            { value: "signer", label: "Signer" },
            { value: "approver", label: "Approver" },
            { value: "copy", label: "Copy" },
          ]}
        />
      </Row>
      <Row label="Level">
        <SegmentedControl<SignatureLevel>
          size="xs"
          fullWidth
          value={requirements.level}
          onChange={(level) => set({ level })}
          options={[
            { value: "drawn", label: "Drawn" },
            { value: "certificate", label: "Certificate" },
            { value: "both", label: "Both" },
          ]}
        />
      </Row>
      <Row label="Boxes">
        <SegmentedControl<BoxPreset>
          size="xs"
          fullWidth
          value={boxPreset(requirements.boxes)}
          onChange={(preset) => set({ boxes: BOXES[preset] })}
          options={[
            { value: "none", label: "Anywhere" },
            { value: "signature", label: "Signature" },
            { value: "both", label: "+ Initials" },
          ]}
        />
      </Row>
      <Row label="Fields">
        <SegmentedControl<FieldPreset>
          size="xs"
          fullWidth
          value={fieldPreset(requirements.autoFields)}
          onChange={(preset) => set({ autoFields: FIELDS[preset] })}
          options={[
            { value: "none", label: "None" },
            { value: "auto", label: "Date, name" },
            { value: "text", label: "+ Text" },
          ]}
        />
      </Row>
      <div className="signer-debug__switches">
        <ToggleSwitch
          size="sm"
          label="Waiting for others"
          checked={requirements.waitingFor.length > 0}
          onChange={(on) =>
            set({ waitingFor: on ? ["Priya Shah", "Jordan Ellis"] : [] })
          }
        />
        <ToggleSwitch
          size="sm"
          label="Access code"
          checked={requirements.accessCode}
          onChange={(accessCode) => set({ accessCode })}
        />
        <ToggleSwitch
          size="sm"
          label="Consent"
          checked={requirements.consent}
          onChange={(consent) => set({ consent })}
        />
        <ToggleSwitch
          size="sm"
          label="Expired"
          checked={requirements.expired}
          onChange={(expired) => set({ expired })}
        />
        <ToggleSwitch
          size="sm"
          label="Message"
          checked={requirements.message !== ""}
          onChange={(on) =>
            set({
              message: on
                ? "Please sign by Friday so we can countersign before the board meeting."
                : "",
            })
          }
        />
      </div>
      <Button
        variant="tertiary"
        size="sm"
        disabled={!overridden && status === "live"}
        onClick={onReset}
      >
        Back to what the sender set
      </Button>
    </section>
  );
}

function Row({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="signer-debug__row">
      <span>{label}</span>
      {children}
    </div>
  );
}
