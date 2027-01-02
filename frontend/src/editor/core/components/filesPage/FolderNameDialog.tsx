import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Group, Modal, Stack, TextInput } from "@mantine/core";
import { Icon } from "@editor/ui/Icon";
import { Button } from "@editor/ui/Button";
import { isImeComposing } from "@editor/utils/imeComposition";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";

interface FolderNameDialogProps {
  opened: boolean;
  title: string;
  initialName?: string;
  submitLabel: string;
  onClose: () => void;
  onSubmit: (name: string) => void | Promise<void>;
  zIndex?: number;
}

export function FolderNameDialog({
  opened,
  title,
  initialName = "",
  submitLabel,
  onClose,
  onSubmit,
  zIndex,
}: FolderNameDialogProps) {
  const { t } = useTranslation();
  const [value, setValue] = useState(initialName);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (opened) {
      setValue(initialName);
      setSubmitting(false);
      setError(null);
    }
  }, [opened, initialName]);

  const submit = async () => {
    const name = value.trim();
    if (!name) return;
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(name);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t(
              "filesPage.folderName.error",
              "Could not save folder. Try again.",
            ),
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={title}
      centered
      zIndex={zIndex}
      size="sm"
      keepMounted
      transitionProps={{ duration: 0 }}
    >
      <Stack gap="sm">
        <TextInput
          autoFocus
          className={privateContentClassName}
          value={value}
          onChange={(e) => setValue(e.currentTarget.value)}
          placeholder={t("filesPage.folderName.placeholder", "Folder name")}
          onKeyDown={(e) => {
            if (isImeComposing(e)) return;
            if (e.key === "Enter") {
              e.preventDefault();
              void submit();
            }
          }}
          maxLength={120}
          aria-label={t("filesPage.folderName.label", "Folder name")}
        />
        {error && (
          <Alert
            color="red"
            icon={<Icon name="circle-alert" size={20} />}
            variant="light"
            role="alert"
          >
            {error}
          </Alert>
        )}
        <Group justify="flex-end">
          <Button variant="secondary" onClick={onClose}>
            {t("filesPage.folderName.cancel", "Cancel")}
          </Button>
          <Button
            onClick={submit}
            loading={submitting}
            disabled={!value.trim()}
          >
            {submitLabel}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
