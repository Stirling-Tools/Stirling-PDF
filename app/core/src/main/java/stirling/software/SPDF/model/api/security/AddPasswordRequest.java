package stirling.software.SPDF.model.api.security;

import io.swagger.v3.oas.annotations.media.Schema;

import lombok.Data;
import lombok.EqualsAndHashCode;
import lombok.ToString;

import stirling.software.common.model.api.PDFFile;

@Data
@EqualsAndHashCode(callSuper = true)
public class AddPasswordRequest extends PDFFile {

    @Schema(
            description =
                    "A second, separate password for the prevent* restrictions: opening the PDF"
                            + " with it lifts them, but the file still opens without it. Must differ"
                            + " from password for the restrictions to hold.",
            format = "password")
    @ToString.Exclude
    private String ownerPassword;

    @Schema(
            description =
                    "Password needed to open the PDF, which is what password protecting a file"
                            + " usually means. Leave empty to only add restrictions.",
            format = "password")
    @ToString.Exclude
    private String password;

    @Schema(
            description =
                    "Credential for authenticating an existing protected source, separate from the new passwords. Omit to retain legacy add-password behaviour.",
            format = "password")
    @ToString.Exclude
    private String sourcePassword;

    @Schema(
            description =
                    "Change permissions on an encrypted source. Omitting or leaving ownerPassword"
                            + " empty retains its passwords and encryption; supplying ownerPassword replaces"
                            + " the permissions password while keeping the opening password and encryption key length.",
            defaultValue = "false")
    private boolean preserveExisting;

    @Schema(
            description = "The length of the encryption key",
            type = "integer",
            allowableValues = {"40", "128", "256"},
            requiredMode = Schema.RequiredMode.NOT_REQUIRED,
            defaultValue = "256")
    private int keyLength = 256;

    @Schema(description = "Whether document assembly is prevented", defaultValue = "false")
    private Boolean preventAssembly = false;

    @Schema(description = "Whether content extraction is prevented", defaultValue = "false")
    private Boolean preventExtractContent = false;

    @Schema(
            description = "Whether content extraction for accessibility is prevented",
            defaultValue = "false")
    private Boolean preventExtractForAccessibility = false;

    @Schema(description = "Whether form filling is prevented", defaultValue = "false")
    private Boolean preventFillInForm = false;

    @Schema(description = "Whether document modification is prevented", defaultValue = "false")
    private Boolean preventModify = false;

    @Schema(
            description = "Whether modification of annotations is prevented",
            defaultValue = "false")
    private Boolean preventModifyAnnotations = false;

    @Schema(description = "Whether printing of the document is prevented", defaultValue = "false")
    private Boolean preventPrinting = false;

    @Schema(description = "Whether faithful printing is prevented", defaultValue = "false")
    private Boolean preventPrintingFaithful = false;
}
