package stirling.software.common.web.mvc;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

/**
 * Spring MVC interceptor contract, run by {@link HandlerInterceptorBridge} around REST resource
 * methods. {@code handler} is a {@link HandlerMethod}.
 */
public interface HandlerInterceptor {

    /** Return {@code false} to stop; whatever was written to {@code response} is sent instead. */
    default boolean preHandle(
            HttpServletRequest request, HttpServletResponse response, Object handler)
            throws Exception {
        return true;
    }

    default void postHandle(
            HttpServletRequest request,
            HttpServletResponse response,
            Object handler,
            ModelAndView modelAndView)
            throws Exception {}

    /** After the response is complete (including streamed bodies). */
    default void afterCompletion(
            HttpServletRequest request, HttpServletResponse response, Object handler, Exception ex)
            throws Exception {}
}
