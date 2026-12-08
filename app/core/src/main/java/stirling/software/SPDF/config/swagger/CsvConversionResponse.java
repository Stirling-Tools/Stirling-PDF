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
 * API response annotation for PDF to CSV conversions. Use for endpoints that convert PDF tables to
 * CSV format.
 */
@Retention(RetentionPolicy.RUNTIME)
@Target(ElementType.METHOD)
@APIResponses(
        value = {
            @APIResponse(
                    responseCode = "200",
                    description = "PDF tables extracted successfully to CSV format",
                    content = {
                        @Content(
                                mediaType = "text/csv",
                                schema =
                                        @Schema(
                                                type = SchemaType.STRING,
                                                format = "binary",
                                                description =
                                                        "CSV file containing extracted table data")),
                        @Content(
                                mediaType = "application/zip",
                                schema =
                                        @Schema(
                                                type = SchemaType.STRING,
                                                format = "binary",
                                                description =
                                                        "ZIP archive containing multiple CSV files when multiple tables are extracted"))
                    }),
            @APIResponse(
                    responseCode = "400",
                    description = "Invalid PDF file or no tables found for extraction",
                    content =
                            @Content(
                                    mediaType = "application/json",
                                    schema = @Schema(implementation = ErrorResponse.class))),
            @APIResponse(responseCode = "204", description = "No tables found in the PDF"),
            @APIResponse(
                    responseCode = "500",
                    description = "Internal server error during table extraction",
                    content =
                            @Content(
                                    mediaType = "application/json",
                                    schema = @Schema(implementation = ErrorResponse.class)))
        })
public @interface CsvConversionResponse {}
