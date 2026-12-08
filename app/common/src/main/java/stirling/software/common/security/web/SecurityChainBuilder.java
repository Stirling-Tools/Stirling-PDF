package stirling.software.common.security.web;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import jakarta.servlet.Filter;

import stirling.software.common.security.AccessDeniedHandler;
import stirling.software.common.security.AuthenticationEntryPoint;

/**
 * Assembles a chain in Spring Security's filter order: context, headers, CORS, logout,
 * authentication filters, servlet API, remember-me, anonymous, exception translation,
 * authorization.
 */
public final class SecurityChainBuilder {

    private final String name;
    private final int order;
    private final RequestMatcher matcher;
    private SecurityContextRepository repository = new RequestAttributeSecurityContextRepository();
    private HeaderWriterFilter.FrameOptions frameOptions = HeaderWriterFilter.FrameOptions.DENY;
    private CorsConfigurationSource cors;
    private Filter logout;
    private final List<Filter> authentication = new ArrayList<>();
    private Filter rememberMe;
    private final List<Filter> beforeAnonymous = new ArrayList<>();
    private AuthenticationEntryPoint entryPoint = new Http403ForbiddenEntryPoint();
    private AccessDeniedHandler accessDeniedHandler = new AccessDeniedHandlerImpl();
    private final List<Filter> beforeAuthorization = new ArrayList<>();
    private AuthorizationFilter authorization = new AuthorizationFilter();

    private SecurityChainBuilder(String name, int order, RequestMatcher matcher) {
        this.name = name;
        this.order = order;
        this.matcher = matcher;
    }

    public static SecurityChainBuilder chain(String name, int order, RequestMatcher matcher) {
        return new SecurityChainBuilder(name, order, matcher);
    }

    public SecurityChainBuilder repository(SecurityContextRepository repository) {
        this.repository = repository;
        return this;
    }

    public SecurityChainBuilder frameOptions(HeaderWriterFilter.FrameOptions frameOptions) {
        this.frameOptions = frameOptions;
        return this;
    }

    public SecurityChainBuilder cors(CorsConfigurationSource cors) {
        this.cors = cors;
        return this;
    }

    public SecurityChainBuilder logout(Filter logout) {
        this.logout = logout;
        return this;
    }

    /** Authentication-processing filters, in the order Spring would place them. */
    public SecurityChainBuilder authenticate(Filter... filters) {
        authentication.addAll(List.of(filters));
        return this;
    }

    public SecurityChainBuilder rememberMe(Filter rememberMe) {
        this.rememberMe = rememberMe;
        return this;
    }

    public SecurityChainBuilder beforeAnonymous(Filter... filters) {
        beforeAnonymous.addAll(List.of(filters));
        return this;
    }

    public SecurityChainBuilder exceptionHandling(
            AuthenticationEntryPoint entryPoint, AccessDeniedHandler accessDeniedHandler) {
        this.entryPoint = entryPoint;
        this.accessDeniedHandler = accessDeniedHandler;
        return this;
    }

    public SecurityChainBuilder beforeAuthorization(Filter... filters) {
        beforeAuthorization.addAll(List.of(filters));
        return this;
    }

    public SecurityChainBuilder authorize(AuthorizationFilter authorization) {
        this.authorization = authorization;
        return this;
    }

    public SecurityFilterChain build() {
        List<Filter> filters = new ArrayList<>();
        filters.add(new SecurityContextHolderFilter(repository));
        filters.add(new HeaderWriterFilter(frameOptions));
        if (cors != null) {
            filters.add(new CorsFilter(cors));
        }
        if (logout != null) {
            filters.add(logout);
        }
        filters.addAll(authentication);
        filters.add(new SecurityContextHolderAwareRequestFilter());
        if (rememberMe != null) {
            filters.add(rememberMe);
        }
        filters.addAll(beforeAnonymous);
        filters.add(new AnonymousAuthenticationFilter(UUID.randomUUID().toString()));
        filters.add(new ExceptionTranslationFilter(entryPoint, accessDeniedHandler));
        filters.addAll(beforeAuthorization);
        filters.add(authorization);
        return new DefaultSecurityFilterChain(name, order, matcher, filters);
    }
}
