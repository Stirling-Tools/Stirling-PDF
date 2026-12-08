package stirling.software.common.web;

import java.io.IOException;
import java.lang.reflect.Method;
import java.net.URLConnection;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import jakarta.ws.rs.Produces;
import jakarta.ws.rs.container.ContainerRequestContext;
import jakarta.ws.rs.container.ContainerResponseContext;
import jakarta.ws.rs.container.ContainerResponseFilter;
import jakarta.ws.rs.container.ResourceInfo;
import jakarta.ws.rs.core.Context;
import jakarta.ws.rs.ext.Provider;

import stirling.software.common.io.Resource;

/**
 * Unwraps a returned {@link ResponseEntity} into status, headers and body, choosing a default
 * content type for String, byte[] and {@link Resource} bodies when neither the entity nor
 * {@code @Produces} names one. Also answers single byte-range requests for resources.
 */
@Provider
public class ResponseEntityFilter implements ContainerResponseFilter {

    private static final Pattern SINGLE_RANGE = Pattern.compile("^bytes=(\\d*)-(\\d*)$");

    @Context ResourceInfo resourceInfo;

    @Override
    public void filter(ContainerRequestContext request, ContainerResponseContext response)
            throws IOException {
        Object entity = response.getEntity();
        if (entity instanceof ResponseEntity<?> responseEntity) {
            response.setStatus(responseEntity.getStatusCodeValue());
            responseEntity
                    .getHeaders()
                    .forEach(
                            (name, values) -> {
                                response.getHeaders().remove(name);
                                for (String value : values) {
                                    response.getHeaders().add(name, value);
                                }
                            });
            if (notModified(request, responseEntity)) {
                response.setStatus(304);
                response.setEntity(null);
                return;
            }
            entity = responseEntity.getBody();
            if (entity == null) {
                response.setEntity(null);
                return;
            }
        } else if (!(entity instanceof Resource)) {
            return;
        }

        String contentType = response.getHeaderString(HttpHeaders.CONTENT_TYPE);
        jakarta.ws.rs.core.MediaType mediaType;
        if (contentType != null) {
            mediaType = jakarta.ws.rs.core.MediaType.valueOf(contentType);
        } else if (hasProduces()) {
            mediaType = response.getMediaType();
        } else {
            mediaType = defaultMediaType(entity);
        }
        if (entity instanceof Resource resource
                && response.getStatus() == 200
                && "GET".equals(request.getMethod())) {
            entity = applyRange(request, response, resource);
        }
        response.setEntity(entity, response.getEntityAnnotations(), mediaType);
    }

    // Spring's checkNotModified: a GET/HEAD 200 whose ETag matches If-None-Match becomes 304
    static boolean notModified(ContainerRequestContext request, ResponseEntity<?> entity) {
        String etag = entity.getHeaders().getETag();
        String ifNoneMatch = request.getHeaderString(HttpHeaders.IF_NONE_MATCH);
        String method = request.getMethod();
        if (etag == null
                || ifNoneMatch == null
                || entity.getStatusCodeValue() != 200
                || !("GET".equals(method) || "HEAD".equals(method))) {
            return false;
        }
        String tag = etag.startsWith("W/") ? etag.substring(2) : etag;
        for (String candidate : ifNoneMatch.split(",")) {
            String c = candidate.trim();
            if ("*".equals(c) || (c.startsWith("W/") ? c.substring(2) : c).equals(tag)) {
                return true;
            }
        }
        return false;
    }

    private Object applyRange(
            ContainerRequestContext request, ContainerResponseContext response, Resource resource)
            throws IOException {
        String range = request.getHeaderString("Range");
        if (range == null
                || !(resource instanceof stirling.software.common.io.FileSystemResource
                        || resource instanceof stirling.software.common.io.ByteArrayResource)) {
            return resource;
        }
        Matcher m = SINGLE_RANGE.matcher(range.trim());
        long total = resource.contentLength();
        if (!m.matches() || (m.group(1).isEmpty() && m.group(2).isEmpty())) {
            return resource;
        }
        long start;
        long end;
        if (m.group(1).isEmpty()) {
            start = Math.max(0, total - Long.parseLong(m.group(2)));
            end = total - 1;
        } else {
            start = Long.parseLong(m.group(1));
            end =
                    m.group(2).isEmpty()
                            ? total - 1
                            : Math.min(Long.parseLong(m.group(2)), total - 1);
        }
        if (start >= total || start > end) {
            response.setStatus(416);
            response.getHeaders().putSingle("Content-Range", "bytes */" + total);
            return null;
        }
        response.setStatus(206);
        response.getHeaders()
                .putSingle("Content-Range", "bytes " + start + "-" + end + "/" + total);
        response.getHeaders().putSingle("Accept-Ranges", "bytes");
        response.getHeaders().remove(HttpHeaders.CONTENT_LENGTH);
        return new ResourceRegion(resource, start, end - start + 1);
    }

    private boolean hasProduces() {
        if (resourceInfo == null) {
            return false;
        }
        Method method = resourceInfo.getResourceMethod();
        return (method != null && method.isAnnotationPresent(Produces.class))
                || (resourceInfo.getResourceClass() != null
                        && resourceInfo.getResourceClass().isAnnotationPresent(Produces.class));
    }

    private static jakarta.ws.rs.core.MediaType defaultMediaType(Object body) {
        if (body instanceof CharSequence) {
            return new jakarta.ws.rs.core.MediaType("text", "plain", StandardCharsets.UTF_8.name());
        }
        if (body instanceof byte[] || body instanceof StreamingResponseBody) {
            return jakarta.ws.rs.core.MediaType.APPLICATION_OCTET_STREAM_TYPE;
        }
        if (body instanceof Resource resource) {
            String guessed =
                    resource.getFilename() == null
                            ? null
                            : URLConnection.guessContentTypeFromName(resource.getFilename());
            return guessed == null
                    ? jakarta.ws.rs.core.MediaType.APPLICATION_OCTET_STREAM_TYPE
                    : jakarta.ws.rs.core.MediaType.valueOf(guessed);
        }
        return jakarta.ws.rs.core.MediaType.APPLICATION_JSON_TYPE;
    }
}
