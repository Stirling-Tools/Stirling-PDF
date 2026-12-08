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
 * API response annotation for PDF to XML conversions. Use for endpoints that convert PDF to XML
 * format.
 */
@Retention(RetentionPolicy.RUNTIME)
@Target(ElementType.METHOD)
@APIResponses(
        value = {
            @APIResponse(
                    responseCode = "200",
                    description = "PDF converted successfully to XML format",
                    content =
                            @Content(
                                    mediaType = "application/xml",
                                    schema =
                                            @Schema(
                                                    type = SchemaType.STRING,
                                                    format = "binary",
                                                    description = "XML file converted from PDF")))
        })
public @interface XmlConversionResponse {}
