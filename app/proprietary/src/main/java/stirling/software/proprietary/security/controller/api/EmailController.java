package stirling.software.proprietary.security.controller.api;

import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;

import jakarta.mail.MessagingException;
import jakarta.validation.Valid;
import jakarta.ws.rs.BeanParam;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.annotations.ConditionalOnProperty;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.ResponseEntity;
import stirling.software.proprietary.mail.MailSendException;
import stirling.software.proprietary.security.model.api.Email;
import stirling.software.proprietary.security.service.EmailService;

/**
 * Controller for handling email-related API requests. This controller exposes an endpoint for
 * sending emails with attachments.
 */
@stirling.software.common.annotations.HttpEndpoint
@stirling.software.common.web.FormOrQueryParams
@Path("/api/v1/general")
@Tag(
        name = "General",
        description =
                """
                Page-level PDF editing: split, merge, rotate, crop, rearrange, and scale pages.
                These endpoints handle most daily "I opened a PDF editor just to…" type tasks.

                Typical uses:
                • Split a large PDF into smaller files (by pages, chapters, or size)
                • Merge several PDFs into one report or pack
                • Rotate or reorder pages before sending or archiving
                • Turn a multi-page document into one long scrolling page
                """)
@RequiredArgsConstructor
@Slf4j
@ConditionalOnProperty(value = "mail.enabled", havingValue = "true", matchIfMissing = false)
public class EmailController {
    private final EmailService emailService;

    /**
     * Endpoint to send an email with an attachment. This method consumes a multipart/form-data
     * request containing the email details and attachment.
     *
     * @param email The Email object containing recipient address, subject, body, and file
     *     attachment.
     * @return ResponseEntity with success or error message.
     */
    @POST
    @Path("/send-email")
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    @AutoJobPostMapping(resourceWeight = ResourceWeight.SMALL_WEIGHT)
    @Operation(
            summary = "Send an email with an attachment",
            description = "This endpoint sends an email with an attachment.")
    public ResponseEntity<String> sendEmailWithAttachment(@Valid @BeanParam Email email) {
        log.info("Sending email to: {}", email.toString());
        try {
            // Calls the service to send the email with attachment
            emailService.sendEmailWithAttachment(email);
            return ResponseEntity.ok("Email sent successfully");
        } catch (MailSendException ex) {
            // handles your "Invalid Addresses" case
            String errorMsg = ex.getMessage();
            log.error("MailSendException: {}", errorMsg, ex);
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR).body(errorMsg);
        } catch (MessagingException e) {
            // Catches any messaging exception (e.g., invalid email address, SMTP server issues)
            String errorMsg = "Failed to send email: " + e.getMessage();
            log.error(errorMsg, e); // Logging the detailed error
            // Returns an error response with status 500 (Internal Server Error)
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR).body(errorMsg);
        }
    }
}
