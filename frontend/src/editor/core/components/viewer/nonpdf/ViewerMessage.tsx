import type { ReactNode } from "react";
import { Center } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { EmptyState } from "@editor/ui/EmptyState";
import { Icon, type IconName } from "@editor/ui/Icon";
import { Spinner } from "@editor/ui/Spinner";

export function ViewerLoading({ label }: { label?: string }) {
  const { t } = useTranslation();
  const text = label ?? t("viewer.nonPdf.loading", "Loading...");
  return (
    <Center style={{ flex: 1 }} role="status">
      <div className="nonpdf-loading">
        <Spinner size="md" label={text} />
        <span aria-hidden>{text}</span>
      </div>
    </Center>
  );
}

interface ViewerMessageProps {
  title: string;
  description?: ReactNode;
  icon?: IconName;
  actions?: ReactNode;
}

export function ViewerMessage({
  title,
  description,
  icon = "file-text",
  actions,
}: ViewerMessageProps) {
  return (
    <Center style={{ flex: 1 }}>
      <EmptyState
        icon={<Icon name={icon} size="2rem" />}
        title={title}
        description={description}
        actions={actions}
      />
    </Center>
  );
}

/** For a file whose bytes the browser could not make sense of. */
export function ViewerReadError({ detail }: { detail?: string }) {
  const { t } = useTranslation();
  return (
    <ViewerMessage
      icon="file-x"
      title={t("viewer.nonPdf.readError", "This file could not be opened")}
      description={
        detail ??
        t(
          "viewer.nonPdf.readErrorDetail",
          "It may be damaged, or saved with the wrong extension.",
        )
      }
    />
  );
}
