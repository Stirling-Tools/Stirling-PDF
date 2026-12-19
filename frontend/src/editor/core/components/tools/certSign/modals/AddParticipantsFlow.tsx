import { useState } from "react";
import { Modal, Stack, TextInput, Group } from "@mantine/core";
import { Button } from "@editor/ui/Button";
import { useTranslation } from "react-i18next";
import { Icon } from "@editor/ui/Icon";
import UserSelector from "@editor/components/shared/UserSelector";
import { GuestSignerInput } from "@editor/components/shared/signing/GuestSignerInput";

interface AddParticipantsFlowProps {
  opened: boolean;
  onClose: () => void;
  onSubmit: (
    userIds: number[],
    guestEmails: string[],
    defaultReason?: string,
  ) => Promise<void>;
}

export const AddParticipantsFlow: React.FC<AddParticipantsFlowProps> = ({
  opened,
  onClose,
  onSubmit,
}) => {
  const { t } = useTranslation();
  const [selectedUserIds, setSelectedUserIds] = useState<number[]>([]);
  const [guestEmails, setGuestEmails] = useState<string[]>([]);
  const [defaultReason, setDefaultReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const participantCount = selectedUserIds.length + guestEmails.length;

  const handleClose = () => {
    setSelectedUserIds([]);
    setGuestEmails([]);
    setDefaultReason("");
    onClose();
  };

  const handleSubmit = async () => {
    setSubmitting(true);
    try {
      await onSubmit(
        selectedUserIds,
        guestEmails,
        defaultReason.trim() || undefined,
      );
      handleClose();
    } catch (error) {
      console.error("Failed to add participants:", error);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      opened={opened}
      onClose={handleClose}
      title={t(
        "certSign.collab.sessionDetail.addParticipants",
        "Add Participants",
      )}
      size="lg"
    >
      <Stack gap="md">
        <UserSelector
          value={selectedUserIds}
          onChange={setSelectedUserIds}
          placeholder={t(
            "certSign.collab.sessionDetail.selectUsers",
            "Select users...",
          )}
        />

        <GuestSignerInput
          value={guestEmails}
          onChange={setGuestEmails}
          disabled={submitting}
        />

        <TextInput
          label={t("certSign.reason", "Default Reason")}
          description={t(
            "certSign.collab.addParticipants.reasonHelp",
            "Pre-set a signing reason for these participants (optional, they can override when signing)",
          )}
          value={defaultReason}
          onChange={(e) => setDefaultReason(e.currentTarget.value)}
          placeholder={t(
            "certSign.collab.addParticipants.reasonPlaceholder",
            "e.g. Approval, Review...",
          )}
          size="sm"
        />

        <Group justify="flex-end">
          <Button variant="secondary" onClick={handleClose}>
            {t("common.cancel", "Cancel")}
          </Button>
          <Button
            accent="success"
            onClick={handleSubmit}
            loading={submitting}
            disabled={participantCount === 0}
            leftSection={<Icon name="plus" size={16} />}
          >
            {t(
              "certSign.collab.addParticipants.add",
              "Add {{count}} Participant(s)",
              {
                count: participantCount,
              },
            )}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
};
