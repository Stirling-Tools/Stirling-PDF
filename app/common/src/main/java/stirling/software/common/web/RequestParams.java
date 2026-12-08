package stirling.software.common.web;

import java.util.List;

import jakarta.ws.rs.core.UriInfo;

/** Request-wide parameter and header maps for handlers that took them as a single map. */
public final class RequestParams {

    private RequestParams() {}

    /** Query parameters plus form fields of the current request, first value per name. */
    @SuppressWarnings("unchecked")
    public static <M> M of(UriInfo uriInfo) {
        java.util.Map<String, String> out = new java.util.LinkedHashMap<>();
        uriInfo.getQueryParameters().forEach((k, v) -> out.put(k, v.isEmpty() ? null : v.get(0)));
        ServletRequestAttributes attributes = RequestContextHolder.getRequestAttributes();
        if (attributes != null) {
            attributes
                    .getRequest()
                    .getParameterMap()
                    .forEach((k, v) -> out.putIfAbsent(k, v.length == 0 ? null : v[0]));
        }
        return (M) out;
    }

    @SuppressWarnings("unchecked")
    public static <M> M headers(jakarta.ws.rs.core.HttpHeaders headers) {
        HttpHeaders out = new HttpHeaders();
        headers.getRequestHeaders().forEach((k, v) -> out.addAll(k, List.copyOf(v)));
        return (M) out;
    }
}
