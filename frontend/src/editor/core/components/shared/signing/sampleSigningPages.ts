import type {
  SigningDetailData,
  SigningRequestData,
} from "@editor/hooks/signing/useSigningSessionController";
import type { ParticipantInfo } from "@editor/types/signingSession";
import type { SigningItem } from "@editor/utils/signingItems";
import type { MyRequirements } from "@editor/utils/signingRequirements";

const PEOPLE = ["Priya Shah", "Jordan Ellis", "Marcus Lee"];

const participants = (signed: number, total: number): ParticipantInfo[] =>
  Array.from({ length: total }, (_, i) => ({
    id: i + 1,
    userId: 900 + i,
    email: `${PEOPLE[i % PEOPLE.length].split(" ")[0].toLowerCase()}@example.com`,
    name: PEOPLE[i % PEOPLE.length],
    status: i < signed ? "SIGNED" : i === signed ? "VIEWED" : "PENDING",
    lastUpdated: new Date().toISOString(),
  }));

export type SamplePage =
  | { kind: "detail"; data: SigningDetailData }
  | {
      kind: "request";
      data: SigningRequestData;
      /** Signer states the sample opens in, for ones the server can't express. */
      debug?: Partial<MyRequirements>;
    };

/** The owner or signer page a sample session opens, in the state its list row shows. */
export function samplePage(
  item: SigningItem,
  pdfFile: File,
  actions: { onBack: () => void; onAction: () => Promise<void> },
): SamplePage {
  const { onBack, onAction } = actions;
  const done = async () => onAction();

  if (item.kind === "session") {
    const people = participants(item.signedCount, item.participantCount);
    return {
      kind: "detail",
      data: {
        session: {
          sessionId: item.sessionId,
          documentName: item.documentName,
          ownerEmail: "you@example.com",
          message: "",
          dueDate: item.dueDate ?? "",
          createdAt: item.createdAt,
          updatedAt: item.createdAt,
          finalized: item.finalized,
          participants: people,
        },
        pdfFile,
        onFinalize: done,
        onLoadSignedPdf: done,
        onAddParticipants: done,
        onRemoveParticipant: done,
        onDelete: done,
        onBack,
        onRefresh: async () => {},
      },
    };
  }

  const closed =
    item.myStatus === "SIGNED" ||
    item.myStatus === "DECLINED" ||
    Boolean(item.finalized);
  return {
    kind: "request",
    debug: item.accessExpired ? { expired: true } : undefined,
    data: {
      signRequest: {
        sessionId: item.sessionId,
        documentName: item.documentName,
        ownerUsername: item.ownerUsername,
        message: "",
        dueDate: item.dueDate,
        createdAt: item.createdAt,
        myStatus: item.myStatus,
        finalized: item.finalized,
        canSign: !closed,
        participants: participants(1, 3),
      },
      pdfFile,
      onSign: done,
      onDecline: done,
      onRefresh: async () => {},
      onBack,
      canSign: !closed,
    },
  };
}
