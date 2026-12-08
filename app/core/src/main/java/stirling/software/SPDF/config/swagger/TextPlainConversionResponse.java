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
 * API response annotation for PDF to plain text conversions. Use for endpoints that extract text
 * content from PDF.
 */
@Retention(RetentionPolicy.RUNTIME)
@Target(ElementType.METHOD)
@APIResponses(
        value = {
            @APIResponse(
                    responseCode = "200",
                    description = "PDF text extracted successfully",
                    content = {
                        @Content(
                                mediaType = "text/plain",
                                schema =
                                        @Schema(
                                                type = SchemaType.STRING,
                                                description =
                                                        "Plain text content extracted from PDF")),
                        @Content(
                                mediaType = "application/rtf",
                                schema =
                                        @Schema(
                                                type = SchemaType.STRING,
                                                format = "binary",
                                                description = "Rich Text Format document"))
                    }),
            @APIResponse(
                    responseCode = "400",
                    description = "Bad request - Invalid input parameters or corrupted PDF",
                    content =
                            @Content(
                                    mediaType = "application/json",
                                    schema = @Schema(implementation = ErrorResponse.class))),
            @APIResponse(
                    responseCode = "413",
                    description = "Payload too large - File exceeds maximum allowed size",
                    content =
                            @Content(
                                    mediaType = "application/json",
                                    schema = @Schema(implementation = ErrorResponse.class))),
            @APIResponse(
                    responseCode = "422",
                    description = "Unprocessable entity - PDF is valid but text extraction failed",
                    content =
                            @Content(
                                    mediaType = "application/json",
                                    schema = @Schema(implementation = ErrorResponse.class))),
            @APIResponse(
                    responseCode = "500",
                    description = "Internal server error - Unexpected error during text extraction",
                    content =
                            @Content(
                                    mediaType = "application/json",
                                    schema = @Schema(implementation = ErrorResponse.class)))
        })
public @interface TextPlainConversionResponse {}
