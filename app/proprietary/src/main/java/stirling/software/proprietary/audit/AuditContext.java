package stirling.software.proprietary.audit;

import jakarta.servlet.http.HttpServletRequest;

/**
 * Request-scoped keys a controller can set to enrich its own audit event with context the generic
 * aspect can't infer from the HTTP request alone (e.g. the policy a pipeline run belongs to). The
 * aspect copies these into the audit data in its {@code finally} block, after the controller body
 * has run. See {@code AuditService#addAutomationContext}.
 */
public final class AuditContext {

    /** Request attribute: the name of the policy/pipeline a run executes. */
    public static final String REQ_ATTR_POLICY_NAME = "stirling.audit.policyName";

    /** Request attribute: the ordered tool endpoint paths a run executes. */
    public static final String REQ_ATTR_POLICY_STEPS = "stirling.audit.policySteps";

    /**
     * Request attribute: the account an anonymous request acts for, such as the username a login
     * attempt names. Ignored when the request is already authenticated.
     */
    public static final String REQ_ATTR_PRINCIPAL = "stirling.audit.principal";

    /** Request attribute: the verified actor an aspect records as the event principal. */
    public static final String REQ_ATTR_SUBJECT = "stirling.audit.subject";

    /** Request attribute: an unverified identity a request claimed, recorded in the event data. */
    public static final String REQ_ATTR_ATTEMPTED_SUBJECT = "stirling.audit.attemptedSubject";

    private static final int MAX_ATTEMPTED_SUBJECT_LENGTH = 200;

    /**
     * Names the verified actor behind this request, which wins over every other principal. Only
     * call it once the request has proved who it is; until then use {@link #setAttemptedSubject}.
     */
    public static void setSubject(HttpServletRequest request, String subject) {
        if (request != null && subject != null) {
            request.setAttribute(REQ_ATTR_SUBJECT, subject);
        }
    }

    /**
     * Names the identity a request claimed but has not proved, recorded as {@code
     * attemptedUsername}. It does not set the principal; {@link #REQ_ATTR_PRINCIPAL} does.
     */
    public static void setAttemptedSubject(HttpServletRequest request, String subject) {
        if (request != null && subject != null) {
            request.setAttribute(REQ_ATTR_ATTEMPTED_SUBJECT, subject);
        }
    }

    public static String subject(HttpServletRequest request) {
        return sanitized(request, REQ_ATTR_SUBJECT, Integer.MAX_VALUE);
    }

    public static String attemptedSubject(HttpServletRequest request) {
        return sanitized(request, REQ_ATTR_ATTEMPTED_SUBJECT, MAX_ATTEMPTED_SUBJECT_LENGTH);
    }

    public static final String REQ_ATTR_SECOND_FACTOR_REQUIRED =
            "stirling.audit.secondFactorRequired";

    public static final String STATUS_CHALLENGED = "challenged";

    public static void markSecondFactorRequired(HttpServletRequest request) {
        if (request != null) {
            request.setAttribute(REQ_ATTR_SECOND_FACTOR_REQUIRED, Boolean.TRUE);
        }
    }

    public static boolean secondFactorRequired(HttpServletRequest request) {
        return request != null
                && Boolean.TRUE.equals(request.getAttribute(REQ_ATTR_SECOND_FACTOR_REQUIRED));
    }

    private static String sanitized(HttpServletRequest request, String attribute, int maxLength) {
        if (request == null) {
            return null;
        }
        Object stored = request.getAttribute(attribute);
        if (stored == null) {
            return null;
        }
        String value = String.valueOf(stored).replaceAll("[\\r\\n]", " ").trim();
        if (value.isEmpty()) {
            return null;
        }
        return value.length() > maxLength ? value.substring(0, maxLength) : value;
    }

    private AuditContext() {}
}
