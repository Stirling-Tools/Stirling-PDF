import { useTranslation } from "react-i18next";
import { SegmentedControl } from "@editor/ui/SegmentedControl";
import { Button } from "@editor/ui/Button";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { Icon } from "@editor/ui/Icon";
import {
  sampleSignBox,
  type SignatureLevel,
  type SignBoxKind,
  type SigningRequirements,
} from "@editor/utils/signingRequirements";

interface SigningRequirementsInputProps {
  value: SigningRequirements;
  onChange: (value: SigningRequirements) => void;
  disabled?: boolean;
}

/** What each signer provides, and whether they sign anywhere or in placed boxes. */
export function SigningRequirementsInput({
  value,
  onChange,
  disabled = false,
}: SigningRequirementsInputProps) {
  const { t } = useTranslation();
  const boxLabel = (kind: SignBoxKind) =>
    kind === "signature"
      ? t("signWorkspace.requirements.boxSignature", "Signature")
      : t("signWorkspace.requirements.boxInitials", "Initials");
  const addBox = (kind: SignBoxKind) => {
    const boxes = value.boxes ?? [];
    onChange({
      ...value,
      boxes: [...boxes, sampleSignBox(kind, boxes.length)],
    });
  };

  return (
    <div className="signing-request__requirements">
      <fieldset disabled={disabled}>
        <legend>
          {t("signWorkspace.requirements.level", "Each signer provides")}
        </legend>
        <SegmentedControl<SignatureLevel>
          fullWidth
          value={value.level}
          onChange={(level) => onChange({ ...value, level })}
          ariaLabel={t(
            "signWorkspace.requirements.level",
            "Each signer provides",
          )}
          options={[
            {
              value: "drawn",
              label: t("signWorkspace.requirements.drawn", "Signature"),
            },
            {
              value: "certificate",
              label: t(
                "signWorkspace.requirements.certificate",
                "Digital certificate",
              ),
            },
            {
              value: "both",
              label: t("signWorkspace.requirements.both", "Both"),
            },
          ]}
        />
        <p className="signing-request__hint">
          {value.level === "drawn"
            ? t(
                "signWorkspace.requirements.drawnHint",
                "Signers draw, type or upload a signature. The finished PDF is sealed with your organization's certificate.",
              )
            : value.level === "certificate"
              ? t(
                  "signWorkspace.requirements.certificateHint",
                  "Signers sign with their own digital certificate: a file, a smart card or one on their device.",
                )
              : t(
                  "signWorkspace.requirements.bothHint",
                  "Signers place a signature and sign with their own digital certificate.",
                )}
        </p>
      </fieldset>

      {value.level !== "certificate" && (
        <fieldset disabled={disabled}>
          <legend>
            {t("signWorkspace.requirements.where", "Where they sign")}
          </legend>
          <SegmentedControl<"anywhere" | "boxes">
            fullWidth
            value={value.boxes ? "boxes" : "anywhere"}
            onChange={(where) =>
              onChange({
                ...value,
                boxes:
                  where === "boxes" ? [sampleSignBox("signature", 0)] : null,
              })
            }
            ariaLabel={t("signWorkspace.requirements.where", "Where they sign")}
            options={[
              {
                value: "anywhere",
                label: t("signWorkspace.requirements.anywhere", "Anywhere"),
              },
              {
                value: "boxes",
                label: t(
                  "signWorkspace.requirements.inBoxes",
                  "In boxes you place",
                ),
              },
            ]}
          />
          {value.boxes && (
            <div className="signing-request__boxes">
              <ul>
                {value.boxes.map((box) => (
                  <li key={box.id}>
                    <Icon
                      name={box.kind === "signature" ? "signature" : "type"}
                      size={16}
                    />
                    <span>{boxLabel(box.kind)}</span>
                    <span className="signing-request__box-page">
                      {t("signWorkspace.requirements.page", "Page {{n}}", {
                        n: box.pageIndex + 1,
                      })}
                    </span>
                    <ActionIcon
                      variant="tertiary"
                      size="sm"
                      aria-label={t(
                        "signWorkspace.requirements.removeBox",
                        "Remove {{name}} box",
                        { name: boxLabel(box.kind) },
                      )}
                      onClick={() =>
                        onChange({
                          ...value,
                          boxes: value.boxes!.filter((b) => b.id !== box.id),
                        })
                      }
                    >
                      <Icon name="x" size={14} />
                    </ActionIcon>
                  </li>
                ))}
              </ul>
              <div className="signing-request__box-actions">
                <Button
                  variant="secondary"
                  size="sm"
                  leftSection={<Icon name="signature" size={16} />}
                  onClick={() => addBox("signature")}
                >
                  {t(
                    "signWorkspace.requirements.addSignature",
                    "Signature box",
                  )}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  leftSection={<Icon name="type" size={16} />}
                  onClick={() => addBox("initials")}
                >
                  {t("signWorkspace.requirements.addInitials", "Initials box")}
                </Button>
              </div>
              <p className="signing-request__hint">
                {t(
                  "signWorkspace.requirements.boxesHint",
                  "Every signer fills these boxes. Placing boxes on the page comes next.",
                )}
              </p>
            </div>
          )}
        </fieldset>
      )}
    </div>
  );
}
