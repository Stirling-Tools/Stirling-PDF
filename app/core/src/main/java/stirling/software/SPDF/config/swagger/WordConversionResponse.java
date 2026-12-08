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
 * API response annotation for PDF to Word document conversions. Use for endpoints that convert PDF
 * to DOCX/DOC formats.
 */
@Retention(RetentionPolicy.RUNTIME)
@Target(ElementType.METHOD)
@APIResponses(
        value = {
            @APIResponse(
                    responseCode = "200",
                    description = "PDF converted successfully to Word document",
                    content = {
                        @Content(
                                mediaType =
                                        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                                schema =
                                        @Schema(
                                                type = SchemaType.STRING,
                                                format = "binary",
                                                description = "Microsoft Word document (DOCX)")),
                        @Content(
                                mediaType = "application/msword",
                                schema =
                                        @Schema(
                                                type = SchemaType.STRING,
                                                format = "binary",
                                                description = "Microsoft Word document (DOC)"))
                    }),
            @APIResponse(
                    responseCode = "400",
                    description =
                            "Bad request - Invalid input parameters, unsupported format, or corrupted PDF",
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
                    description =
                            "Unprocessable entity - PDF is valid but cannot be converted to Word format",
                    content =
                            @Content(
                                    mediaType = "application/json",
                                    schema = @Schema(implementation = ErrorResponse.class))),
            @APIResponse(
                    responseCode = "500",
                    description = "Internal server error - Unexpected error during Word conversion",
                    content =
                            @Content(
                                    mediaType = "application/json",
                                    schema = @Schema(implementation = ErrorResponse.class)))
        })
public @interface WordConversionResponse {}
