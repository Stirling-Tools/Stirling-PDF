package stirling.software.common.web.mvc;

/** Request attributes set for the matched resource method. */
public final class HandlerMapping {
    /** The matched route template, e.g. {@code /api/v1/policies/{id}/run}. */
    public static final String BEST_MATCHING_PATTERN_ATTRIBUTE =
            "org.springframework.web.servlet.HandlerMapping.bestMatchingPattern";

    /** {@code Map<String, String>} of path variables. */
    public static final String URI_TEMPLATE_VARIABLES_ATTRIBUTE =
            "org.springframework.web.servlet.HandlerMapping.uriTemplateVariables";

    /** The {@link HandlerMethod} chosen for the request. */
    public static final String BEST_MATCHING_HANDLER_ATTRIBUTE =
            "org.springframework.web.servlet.HandlerMapping.bestMatchingHandler";

    private HandlerMapping() {}
}
