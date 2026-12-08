package stirling.software.SPDF.controller.api;

import java.util.Optional;
import java.util.concurrent.TimeUnit;

import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;
import org.jboss.resteasy.reactive.RestPath;

import jakarta.ws.rs.GET;
import jakarta.ws.rs.Path;

import lombok.RequiredArgsConstructor;

import stirling.software.SPDF.service.EditorFontRegistry;
import stirling.software.SPDF.service.EditorFontRegistry.EditorFontManifest;
import stirling.software.SPDF.service.EditorFontRegistry.FontFile;
import stirling.software.SPDF.service.EditorFontRegistry.Snapshot;
import stirling.software.common.io.Resource;
import stirling.software.common.web.CacheControl;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.ResponseEntity;

@stirling.software.common.annotations.HttpEndpoint
@Path("/api/v1/ui-data")
@Tag(
        name = "UI Data",
        description =
                """
                User interface data services for dynamic frontend applications and user experience customization.

                This endpoint group provides data services for frontend applications to render personalized
                interfaces and deliver optimized experiences based on system configuration.

                Common use cases:
                • Dynamic UI customization, multi-language support, and feature configuration
                • Real-time status delivery, corporate branding, and mobile optimization
                • Progressive web application (PWA) configuration

                Business applications:
                • Brand customization, user experience optimization, and accessibility compliance
                • Multi-tenant customization, training support, and performance optimization

                Operational scenarios:
                • Frontend deployment, UI A/B testing, and system integration
                • Mobile synchronization and offline capability enhancement

                Target users: Frontend developers, UI/UX designers, and organizations requiring
                customizable user interfaces and optimized user experiences.
                """)
@RequiredArgsConstructor
public class EditorFontController {

    private static final CacheControl MANIFEST_CACHE = CacheControl.noCache().cachePrivate();
    private static final CacheControl FONT_CACHE =
            CacheControl.maxAge(365, TimeUnit.DAYS).cachePrivate().immutable();

    private final EditorFontRegistry registry;

    @GET
    @Path("/editor-fonts")
    @Operation(summary = "List the server-provided fonts the PDF text editor can embed")
    public ResponseEntity<EditorFontManifest> manifest() {
        Snapshot snapshot = registry.snapshot();
        return ResponseEntity.ok()
                .cacheControl(MANIFEST_CACHE)
                .eTag(snapshot.etag())
                .body(snapshot.manifest());
    }

    @GET
    @Path("/editor-fonts/{id}")
    @Operation(summary = "Download one server-provided editor font face by its content hash")
    public ResponseEntity<Resource> font(@RestPath String id) {
        Optional<FontFile> file = registry.resolve(id);
        if (file.isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        FontFile font = file.get();
        return ResponseEntity.ok()
                .cacheControl(FONT_CACHE)
                .eTag(id)
                .header("X-Content-Type-Options", "nosniff")
                .contentType(MediaType.parseMediaType("font/" + font.format()))
                .contentLength(font.size())
                .body(font.resource());
    }
}
