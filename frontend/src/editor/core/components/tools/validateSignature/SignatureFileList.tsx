import { useState } from "react";
import { Collapse, Group, Stack, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type {
  SignatureValidationReportEntry,
  SignatureValidationSignature,
} from "@editor/types/validateSignature";
import {
  computeSignatureStatus,
  type SignatureStatusKind,
} from "@editor/hooks/tools/validateSignature/utils/signatureStatus";
import { PrivateContent } from "@editor/components/shared/PrivateContent";
import { Icon } from "@editor/ui/Icon";
import "@editor/components/tools/validateSignature/SignatureFileList.css";

const STATUS_COLOR: Record<SignatureStatusKind, string> = {
  valid: "var(--signature-valid-text)",
  warning: "var(--c-warning-text)",
  invalid: "var(--c-danger-text)",
  neutral: "var(--c-text-muted)",
};

// Files that need attention come first; the sort is stable, so ties keep the upload order.
const SEVERITY: Record<SignatureStatusKind, number> = {
  invalid: 0,
  warning: 1,
  neutral: 2,
  valid: 3,
};

interface FileStatus {
  kind: SignatureStatusKind;
  label: string;
}

function fileStatus(
  entry: SignatureValidationReportEntry,
  t: TFunction<"translation">,
): FileStatus {
  if (entry.error) {
    return {
      kind: "invalid",
      label: t("validateSignature.status.failed", "Couldn't check"),
    };
  }
  if (entry.signatures.length === 0) {
    return {
      kind: "neutral",
      label: t("validateSignature.noSignaturesShort", "No signatures"),
    };
  }
  const kinds = entry.signatures.map((s) => computeSignatureStatus(s, t).kind);
  const invalid = kinds.filter((kind) => kind === "invalid").length;
  if (invalid > 0) {
    return {
      kind: "invalid",
      label: t(
        "validateSignature.report.signaturesInvalid",
        "{{count}} invalid",
        { count: invalid },
      ),
    };
  }
  const warning = kinds.filter((kind) => kind === "warning").length;
  if (warning > 0) {
    return {
      kind: "warning",
      label: t(
        "validateSignature.report.signaturesUnverified",
        "{{count}} need review",
        { count: warning },
      ),
    };
  }
  return {
    kind: "valid",
    label: t("validateSignature.status.allValid", "All valid"),
  };
}

function SignatureRow({
  signature,
  index,
}: {
  signature: SignatureValidationSignature;
  index: number;
}) {
  const { t } = useTranslation();
  const { kind } = computeSignatureStatus(signature, t);
  const labels: Record<SignatureStatusKind, string> = {
    valid: t("validateSignature.status.valid", "Valid"),
    warning: t("validateSignature.status.needsReview", "Needs review"),
    invalid: t("validateSignature.status.invalid", "Invalid"),
    neutral: "-",
  };
  return (
    <li className="signature-file-list__signature">
      <span className="signature-file-list__signer">
        <span className="signature-file-list__index">{index + 1}</span>
        <PrivateContent>{signature.signerName || "-"}</PrivateContent>
      </span>
      <span
        className="signature-file-list__status"
        style={{ color: STATUS_COLOR[kind] }}
      >
        {labels[kind]}
      </span>
    </li>
  );
}

function SignatureRows({ entry }: { entry: SignatureValidationReportEntry }) {
  return (
    <ol className="signature-file-list__signatures">
      {entry.signatures.map((signature, index) => (
        <SignatureRow key={signature.id} signature={signature} index={index} />
      ))}
    </ol>
  );
}

function FileName({ entry }: { entry: SignatureValidationReportEntry }) {
  return (
    <span className="signature-file-list__name">
      <PrivateContent>{entry.fileName}</PrivateContent>
    </span>
  );
}

function FoldingFile({
  entry,
  status,
}: {
  entry: SignatureValidationReportEntry;
  status: FileStatus;
}) {
  const [open, setOpen] = useState(status.kind !== "valid");
  return (
    <div className="signature-file-list__file">
      <button
        type="button"
        className="signature-file-list__toggle"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <Icon name={open ? "chevron-down" : "chevron-right"} size={14} />
        <FileName entry={entry} />
        {/* Unfolded, the rows below already give each status. */}
        {!open && (
          <span
            className="signature-file-list__status"
            style={{ color: STATUS_COLOR[status.kind] }}
          >
            {status.label}
          </span>
        )}
      </button>
      <Collapse in={open}>
        <div className="signature-file-list__nested">
          <SignatureRows entry={entry} />
        </div>
      </Collapse>
    </div>
  );
}

interface SignatureFileListProps {
  results: SignatureValidationReportEntry[];
}

/** Every signature with its signer and status, grouped by file. One file is never folded. */
export function SignatureFileList({ results }: SignatureFileListProps) {
  const { t } = useTranslation();
  const files = results
    .map((entry) => ({ entry, status: fileStatus(entry, t) }))
    .sort((a, b) => SEVERITY[a.status.kind] - SEVERITY[b.status.kind]);

  return (
    <Stack gap={0} className="signature-file-list">
      {files.map(({ entry, status }) => {
        const foldable = entry.signatures.length > 0 && !entry.error;
        if (foldable && files.length > 1) {
          return (
            <FoldingFile key={entry.fileId} entry={entry} status={status} />
          );
        }
        return (
          <div key={entry.fileId} className="signature-file-list__file">
            <Group
              justify="space-between"
              wrap="nowrap"
              gap="sm"
              className="signature-file-list__heading"
              pl={files.length > 1 ? 22 : 0}
            >
              <FileName entry={entry} />
              {!foldable && files.length > 1 && (
                <span
                  className="signature-file-list__status"
                  style={{ color: STATUS_COLOR[status.kind] }}
                >
                  {status.label}
                </span>
              )}
            </Group>
            {foldable && <SignatureRows entry={entry} />}
            {!foldable && files.length === 1 && (
              <Text size="sm" c="dimmed">
                {entry.error ??
                  t(
                    "validateSignature.noSignatures",
                    "No digital signatures found in this document",
                  )}
              </Text>
            )}
          </div>
        );
      })}
    </Stack>
  );
}
