package stirling.software.common.web;

import org.jboss.resteasy.reactive.server.core.CurrentRequestManager;
import org.jboss.resteasy.reactive.server.core.ResteasyReactiveRequestContext;
import org.jboss.resteasy.reactive.server.core.multipart.FormData;

import jakarta.servlet.http.HttpServletRequest;

/** Reads a request parameter from the query string, a urlencoded body, or a multipart field. */
public final class RequestParameters {

    private RequestParameters() {}

    public static String get(HttpServletRequest request, String name) {
        String value = null;
        try {
            value = request == null ? null : request.getParameter(name);
        } catch (RuntimeException ignored) {
            // No active servlet request on this thread
        }
        if (value != null) {
            return value;
        }
        ResteasyReactiveRequestContext context = CurrentRequestManager.get();
        if (context != null) {
            Object query = context.getQueryParameter(name, true, false);
            if (query instanceof java.util.List<?> list) {
                query = list.isEmpty() ? null : list.get(0);
            }
            if (query != null) {
                return query.toString();
            }
            FormData form = context.getFormData();
            if (form != null && form.getFirst(name) != null) {
                org.jboss.resteasy.reactive.server.multipart.FormValue field = form.getFirst(name);
                return field.isFileItem() ? null : field.getValue();
            }
        }
        return null;
    }
}
