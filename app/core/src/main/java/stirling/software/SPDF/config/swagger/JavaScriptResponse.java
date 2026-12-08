package stirling.software.SPDF.config.swagger;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

import org.eclipse.microprofile.openapi.annotations.enums.SchemaType;
import org.eclipse.microprofile.openapi.annotations.media.Content;
import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.eclipse.microprofile.openapi.annotations.responses.APIResponse;
import org.eclipse.microprofile.openapi.annotations.responses.APIResponses;

/**
 * API response annotation for JavaScript extraction from PDFs. Use for endpoints that extract
 * JavaScript code from PDF documents.
 */
@Retention(RetentionPolicy.RUNTIME)
@Target(ElementType.METHOD)
@APIResponses(
        value = {
            @APIResponse(
                    responseCode = "200",
                    description = "JavaScript extracted successfully from PDF",
                    content =
                            @Content(
                                    mediaType = "text/plain",
                                    schema =
                                            @Schema(
                                                    type = SchemaType.STRING,
                                                    format = "binary",
                                                    description =
                                                            "JavaScript code extracted from PDF")))
        })
public @interface JavaScriptResponse {}
