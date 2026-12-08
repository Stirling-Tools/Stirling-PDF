package stirling.software.SPDF.model.api.security;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.model.api.PDFFile;

@Data
@EqualsAndHashCode(callSuper = true)
public class TimestampPdfRequest extends PDFFile {

    @RestForm
    @Schema(
            description =
                    "URL of the RFC 3161 Time Stamp Authority (TSA) server."
                            + " Must be one of the built-in presets (DigiCert, Sectigo, SSL.com,"
                            + " FreeTSA, MeSign) or an admin-configured URL in"
                            + " settings.yml (security.timestamp.customTsaUrls)."
                            + " If omitted, the server default is used"
                            + " (security.timestamp.defaultTsaUrl, DigiCert unless changed).",
            example = "http://timestamp.digicert.com")
    private String tsaUrl;
}
