export interface WetSignatureMetadata {
  type: "canvas" | "image" | "text";
  data: string; // Base64 image data URL, including rasterized typed text
  page: number; // Zero-indexed page number
  x: number; // Fraction of page width, from the left
  y: number; // Fraction of page height, from the top
  width: number; // Fraction of page width
  height: number; // Fraction of page height
}

export interface SessionSummary {
  status?: "IN_PROGRESS" | "COMPLETED" | "CANCELLED";
  sessionId: string;
  documentName: string;
  createdAt: string;
  participantCount: number;
  signedCount: number;
  participants?: Pick<ParticipantInfo, "id" | "status" | "lastUpdated">[];
  finalized: boolean;
  dueDate?: string;
}

export interface SessionDetail {
  sessionId: string;
  documentName: string;
  ownerEmail: string;
  message: string;
  dueDate: string;
  createdAt: string;
  updatedAt: string;
  finalized: boolean;
  participants: ParticipantInfo[];
  /** Participants whose signature must still come from their own device. */
  awaitingDeviceSignatures?: number[];
}

export interface ParticipantInfo {
  id: number;
  userId: number;
  email: string;
  name: string;
  status: "PENDING" | "NOTIFIED" | "VIEWED" | "SIGNED" | "DECLINED";
  lastUpdated: string;
  // Signature appearance settings (owner-controlled)
  showSignature?: boolean;
  pageNumber?: number;
  reason?: string;
  location?: string;
  showLogo?: boolean;
  // Wet signatures (visual annotations placed by participant)
  wetSignatures?: WetSignatureMetadata[];
  deviceSignature?: DeviceSignatureState | null;
}

/** A signature from the participant's own device: chosen, being waited for, or left out. */
export type DeviceSignatureState = "DECLARED" | "PENDING" | "OMITTED";

export interface UserSummary {
  userId: number;
  username: string;
  displayName: string;
  teamName: string | null;
  enabled: boolean;
}

export interface SignRequestSummary {
  sessionId: string;
  documentName: string;
  ownerUsername: string;
  createdAt: string;
  dueDate: string;
  myStatus: "PENDING" | "NOTIFIED" | "VIEWED" | "SIGNED" | "DECLINED";
  finalized?: boolean;
  /** Server-evaluated access expiry, independent of the advisory due date. */
  accessExpired?: boolean;
  /** Closed for this participant, including non-signing roles; submitted signatures alone do not close it. */
  closed?: boolean;
}

export interface SignRequestDetail {
  sessionId: string;
  documentName: string;
  ownerUsername: string;
  message: string;
  dueDate: string;
  createdAt: string;
  myStatus: "PENDING" | "NOTIFIED" | "VIEWED" | "SIGNED" | "DECLINED";
  finalized?: boolean;
  canSign?: boolean;
  participants?: SigningParticipantPreview[];
  // Signature appearance settings (read-only, configured by owner)
  showSignature?: boolean;
  pageNumber?: number;
  reason?: string;
  location?: string;
  showLogo?: boolean;
  showCertificateDetails?: boolean;
  includeSummaryPage?: boolean;
  /** Signature fields other participants already sign into. */
  claimedFields?: string[];
  /** This participant chose a certificate on their own device. */
  signsOnDevice?: boolean;
  /** Finalization has applied the marks and waits only for device signatures. */
  awaitingDevices?: boolean;
  /** The device key to sign with while the session waits for this participant. */
  deviceSigning?: DeviceSigningKey | null;
}

export interface DeviceSigningKey {
  deviceCertType: "WINDOWS_STORE" | "MACOS_KEYCHAIN" | "PKCS11";
  alias?: string;
  pkcs11LibraryPath?: string;
  pkcs11Slot?: number;
  requireToken?: boolean;
  sha256: string;
}

/** What the owner decides for every participant's stamp when requesting signatures. */
export interface SessionStampSettings {
  showSignature: boolean;
  pageNumber: number;
  reason: string;
  location: string;
  showWatermark: boolean;
  showCertificateDetails: boolean;
  includeSummaryPage: boolean;
}

/** Public participant progress; contains neither certificate credentials nor share tokens. */
export type SigningParticipantPreview = Pick<
  ParticipantInfo,
  "id" | "name" | "status" | "wetSignatures" | "deviceSignature"
>;
