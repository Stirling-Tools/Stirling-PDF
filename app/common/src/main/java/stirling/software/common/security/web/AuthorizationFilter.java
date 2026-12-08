package stirling.software.common.security.web;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Predicate;

import jakarta.servlet.Filter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletRequest;
import jakarta.servlet.ServletResponse;
import jakarta.servlet.http.HttpServletRequest;

import stirling.software.common.security.AccessDeniedException;
import stirling.software.common.security.Authentication;
import stirling.software.common.security.AuthenticationTrustResolverImpl;
import stirling.software.common.security.SecurityContextHolder;

/** {@code authorizeHttpRequests}: the first matching rule decides; no match denies. */
public class AuthorizationFilter implements Filter {

    private static final AuthenticationTrustResolverImpl TRUST =
            new AuthenticationTrustResolverImpl();

    public static final Predicate<Authentication> PERMIT_ALL = a -> true;
    public static final Predicate<Authentication> AUTHENTICATED =
            a -> a != null && a.isAuthenticated() && !TRUST.isAnonymous(a);

    private record Rule(RequestMatcher matcher, Predicate<Authentication> decision) {}

    private final List<Rule> rules = new ArrayList<>();

    public AuthorizationFilter rule(RequestMatcher matcher, Predicate<Authentication> decision) {
        rules.add(new Rule(matcher, decision));
        return this;
    }

    @Override
    public void doFilter(ServletRequest req, ServletResponse res, FilterChain chain)
            throws IOException, ServletException {
        HttpServletRequest request = (HttpServletRequest) req;
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        for (Rule rule : rules) {
            if (rule.matcher().matches(request)) {
                if (!rule.decision().test(auth)) {
                    throw new AccessDeniedException("Access Denied");
                }
                chain.doFilter(req, res);
                return;
            }
        }
        throw new AccessDeniedException("Access Denied");
    }
}
