package stirling.software.proprietary.workflow.dto;

import java.util.List;

import org.jboss.resteasy.reactive.RestForm;

import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

import stirling.software.proprietary.workflow.model.WorkflowType;

/**
 * Request DTO for creating a new workflow session. Used to initialize workflow sessions with
 * participants and settings.
 */
@Data
@NoArgsConstructor
@AllArgsConstructor
public class WorkflowCreationRequest {

    /** Type of workflow to create (SIGNING, REVIEW, APPROVAL) */
    @RestForm private WorkflowType workflowType;

    /** Display name for the document in the workflow */
    @RestForm private String documentName;

    /** Owner's email address (optional, used for notifications) */
    @RestForm private String ownerEmail;

    /** Message/instructions for participants */
    @RestForm private String message;

    /** Due date for workflow completion (flexible string format) */
    @RestForm private String dueDate;

    /** List of participant user IDs (for registered users) */
    @RestForm private List<Long> participantUserIds;

    /** List of participant email addresses (for external/unregistered users) */
    @RestForm private List<String> participantEmails;

    /** Workflow-specific metadata (JSON string) */
    @RestForm private String workflowMetadata;
}
