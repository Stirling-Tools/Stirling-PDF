import type { SignaturePreview } from "@editor/components/viewer/viewerTypes";
import { getFileColor } from "@editor/utils/fileColors";
import type { SigningParticipantPreview } from "@editor/types/signingSession";

/** Only submitted marks overlay the original PDF; finalized PDFs already contain those marks. */
export function getSubmittedSignaturePreviews(session: {
  finalized?: boolean;
  /** The document shown already has the marks while device signatures are outstanding. */
  awaitingDevices?: boolean;
  awaitingDeviceSignatures?: number[];
  participants?: SigningParticipantPreview[];
}): SignaturePreview[] {
  if (
    session.finalized ||
    session.awaitingDevices ||
    (session.awaitingDeviceSignatures?.length ?? 0) > 0
  ) {
    return [];
  }
  return (session.participants ?? []).flatMap(
    (participant, participantIndex) =>
      participant.status !== "SIGNED"
        ? []
        : (participant.wetSignatures ?? []).map((mark, index) => ({
            id: `participant-${participant.id}-sig-${index}`,
            pageIndex: mark.page,
            x: mark.x,
            y: mark.y,
            width: mark.width,
            height: mark.height,
            signatureData: mark.data,
            signatureType: "image" as const,
            color: getFileColor(participantIndex),
            participantName: participant.name,
          })),
  );
}
