package stirling.software.proprietary.web;

import java.io.IOException;
import java.util.UUID;

import org.slf4j.MDC;

import io.github.pixee.security.Newlines;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.web.OncePerRequestFilter;

/** Guarantees every request carries a stable X-Request-Id; propagates to MDC. */
@Slf4j
@ApplicationScoped
public class CorrelationIdFilter extends OncePerRequestFilter {

    public static final String HEADER = "X-Request-Id";
    public static final String MDC_KEY = "requestId";

    @Override
    protected void doFilterInternal(
            HttpServletRequest req, HttpServletResponse res, FilterChain chain)
            throws ServletException, IOException {

        try {
            String id = req.getHeader(HEADER);
            if (!org.apache.commons.lang3.StringUtils.isNotBlank(id)) {
                id = UUID.randomUUID().toString();
            }
            req.setAttribute(MDC_KEY, id);
            MDC.put(MDC_KEY, id);
            res.setHeader(HEADER, Newlines.stripAll(id));

            chain.doFilter(req, res);
        } finally {
            MDC.remove(MDC_KEY);
        }
    }
}
