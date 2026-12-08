package stirling.software.SPDF.model.api.security;

import org.eclipse.microprofile.openapi.annotations.enums.SchemaType;
import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;
import lombok.ToString;

import stirling.software.common.model.api.PDFFile;

@Data
@EqualsAndHashCode(callSuper = true)
public class AddPasswordRequest extends PDFFile {

    @RestForm
    @Schema(
            description =
                    "Password needed to change the prevent* restrictions. Must differ from"
                            + " password for them to hold.",
            format = "password")
    @ToString.Exclude
    private String ownerPassword;

    @RestForm
    @Schema(
            description = "Password needed to open the PDF. Leave empty to only add restrictions.",
            format = "password")
    @ToString.Exclude
    private String password;

    @RestForm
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
    @RestForm
    private boolean preserveExisting;

    @RestForm
    @Schema(
            description = "The length of the encryption key",
            type = SchemaType.INTEGER,
            enumeration = {"40", "128", "256"},
            defaultValue = "256")
    private int keyLength = 256;

    @RestForm
    @Schema(description = "Whether document assembly is prevented", defaultValue = "false")
    private Boolean preventAssembly = false;

    @RestForm
    @Schema(description = "Whether content extraction is prevented", defaultValue = "false")
    private Boolean preventExtractContent = false;

    @RestForm
    @Schema(
            description = "Whether content extraction for accessibility is prevented",
            defaultValue = "false")
    private Boolean preventExtractForAccessibility = false;

    @RestForm
    @Schema(description = "Whether form filling is prevented", defaultValue = "false")
    private Boolean preventFillInForm = false;

    @RestForm
    @Schema(description = "Whether document modification is prevented", defaultValue = "false")
    private Boolean preventModify = false;

    @RestForm
    @Schema(
            description = "Whether modification of annotations is prevented",
            defaultValue = "false")
    private Boolean preventModifyAnnotations = false;

    @RestForm
    @Schema(description = "Whether printing of the document is prevented", defaultValue = "false")
    private Boolean preventPrinting = false;

    @RestForm
    @Schema(description = "Whether faithful printing is prevented", defaultValue = "false")
    private Boolean preventPrintingFaithful = false;
}
