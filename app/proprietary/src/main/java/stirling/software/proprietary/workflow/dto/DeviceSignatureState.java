package stirling.software.proprietary.workflow.dto;

/** Where a signature made on a participant's own device stands. */
public enum DeviceSignatureState {
    /** Chosen, but the owner has not finalized the other signatures yet. */
    DECLARED,
    /** The document waits for it. */
    PENDING,
    /** The owner closed the session without it. */
    OMITTED
}
