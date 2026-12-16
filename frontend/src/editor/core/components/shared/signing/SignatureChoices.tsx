import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@editor/ui/Button";
import { SignatureSection } from "@editor/components/tools/sign/wallet/SignatureSection";
import {
  NewSignatureTile,
  SignatureTile,
} from "@editor/components/tools/sign/wallet/SignatureTile";

export interface SignatureChoice {
  key: string;
  label: string;
  dataUrl: string;
  isDefault?: boolean;
  badge?: string;
}

interface SignatureChoicesProps {
  choices: SignatureChoice[];
  /** The choice being placed, shown selected. */
  placingKey: string | null;
  onPick: (choice: SignatureChoice) => void;
  onNew: () => void;
  disabled?: boolean;
}

// With the new-signature tile this fills two rows of the two-column grid.
const COLLAPSED_COUNT = 3;

/** The signer's signatures as Sign's tiles: picking one places it, picking it again stops. */
export function SignatureChoices({
  choices,
  placingKey,
  onPick,
  onNew,
  disabled = false,
}: SignatureChoicesProps) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const overflows = choices.length > COLLAPSED_COUNT;
  let shown = choices;
  if (overflows && !expanded) {
    shown = choices.slice(0, COLLAPSED_COUNT);
    // The one being placed stays in view.
    const placing = choices.find((choice) => choice.key === placingKey);
    if (placing && !shown.includes(placing)) {
      shown = [...shown.slice(0, COLLAPSED_COUNT - 1), placing];
    }
  }
  return (
    <>
      <SignatureSection title={t("sign.wallet.yours", "Your signatures")}>
        {shown.map((choice) => (
          <SignatureTile
            key={choice.key}
            label={choice.label}
            dataUrl={choice.dataUrl}
            isDefault={choice.isDefault}
            badge={choice.badge}
            selected={placingKey === choice.key}
            disabled={disabled}
            actions={[]}
            onClick={() => onPick(choice)}
          />
        ))}
        <NewSignatureTile
          label={t("sign.wallet.new", "New signature")}
          disabled={disabled}
          onClick={onNew}
        />
      </SignatureSection>
      {overflows && (
        <Button
          variant="tertiary"
          size="sm"
          onClick={() => setExpanded(!expanded)}
          aria-expanded={expanded}
        >
          {expanded
            ? t("certSign.appearance.graphic.showLess", "Show less")
            : t("certSign.appearance.graphic.showMore", "Show more")}
        </Button>
      )}
    </>
  );
}
