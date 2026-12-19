import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import "@editor/components/shared/signing/signingDetail.css";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";

interface SigningSessionHeaderProps {
  documentName: string;
  owner: string;
  createdAt: string;
  dueDate: string;
  message: string;
  status: ReactNode;
  actions?: ReactNode;
}

/** Shared document and sender information for owner and participant session views. */
export function SigningSessionHeader({
  documentName,
  owner,
  createdAt,
  dueDate,
  message,
  status,
  actions,
}: SigningSessionHeaderProps) {
  const { t } = useTranslation();
  const due =
    dueDate &&
    new Date(`${dueDate.slice(0, 10)}T00:00:00`).toLocaleDateString();
  return (
    <header className="signing-detail__header">
      <div className="signing-detail__title-row">
        <h2 className={privateContentClassName}>{documentName}</h2>
        {status}
        {actions}
      </div>
      <p className="signing-detail__meta">
        <span className={owner ? privateContentClassName : undefined}>
          {owner || t("signWorkspace.createdByMe", "Created by me")}
        </span>
        {" · "}
        <time dateTime={createdAt}>
          {new Date(createdAt).toLocaleDateString()}
        </time>
        {due && (
          <>
            {" · "}
            <time dateTime={dueDate}>
              {t("signingDetail.dueOn", "Due {{date}}", { date: due })}
            </time>
          </>
        )}
      </p>
      {message && (
        <p className="signing-detail__message" title={message}>
          {message}
        </p>
      )}
    </header>
  );
}
