package stirling.software.common.web;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.jboss.resteasy.reactive.server.ServerRequestFilter;
import org.jboss.resteasy.reactive.server.core.ResteasyReactiveRequestContext;
import org.jboss.resteasy.reactive.server.core.multipart.FormData;
import org.jboss.resteasy.reactive.server.spi.ResteasyReactiveContainerRequestContext;

import io.undertow.servlet.handlers.ServletRequestContext;

/**
 * Copies servlet parameters (query string and an urlencoded body Undertow already read) into the
 * form data, so @RestForm sees them unless the multipart body has them.
 */
public class FormOrQueryParamsFilter {

    static final int MAX_PARAMS = 1000;

    @FormOrQueryParams
    @ServerRequestFilter(readBody = true)
    public void copyQueryToForm(ResteasyReactiveContainerRequestContext request) {
        Map<String, List<String>> query = servletParameters();
        if (query.isEmpty()) {
            query = request.getUriInfo().getQueryParameters();
        }
        if (query.isEmpty()) {
            return;
        }
        ResteasyReactiveRequestContext context =
                (ResteasyReactiveRequestContext) request.getServerRequestContext();
        FormData form = context.getFormData();
        if (form == null) {
            form = new FormData(MAX_PARAMS);
            context.setFormData(form);
        }
        for (Map.Entry<String, List<String>> e : query.entrySet()) {
            if (!form.contains(e.getKey())) {
                for (String value : e.getValue()) {
                    form.add(e.getKey(), value);
                }
            }
        }
    }

    private static Map<String, List<String>> servletParameters() {
        ServletRequestContext current = ServletRequestContext.current();
        if (current == null || current.getServletRequest() == null) {
            return Map.of();
        }
        Map<String, List<String>> out = new LinkedHashMap<>();
        current.getServletRequest().getParameterMap().forEach((k, v) -> out.put(k, List.of(v)));
        return out;
    }
}
