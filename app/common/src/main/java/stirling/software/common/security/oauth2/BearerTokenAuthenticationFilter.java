package stirling.software.common.security.oauth2;

import java.io.IOException;
import java.util.function.Function;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import stirling.software.common.security.AbstractAuthenticationToken;
import stirling.software.common.security.AuthenticationEntryPoint;
import stirling.software.common.security.AuthenticationException;
import stirling.software.common.security.AuthenticationServiceException;
import stirling.software.common.security.BadJwtException;
import stirling.software.common.security.Jwt;
import stirling.software.common.security.JwtDecoder;
import stirling.software.common.security.JwtException;
import stirling.software.common.security.SecurityContext;
import stirling.software.common.security.SecurityContextHolder;
import stirling.software.common.security.WebAuthenticationDetailsSource;
import stirling.software.common.security.web.RequestAttributeSecurityContextRepository;
import stirling.software.common.security.web.SecurityContextRepository;
import stirling.software.common.web.OncePerRequestFilter;

/**
 * Spring's {@code BearerTokenAuthenticationFilter} with {@code JwtAuthenticationProvider}: decode,
 * convert, set the context; failures go to the entry point, service errors propagate.
 */
public class BearerTokenAuthenticationFilter extends OncePerRequestFilter {

    private final JwtDecoder decoder;
    private final Function<Jwt, AbstractAuthenticationToken> converter;
    private final WebAuthenticationDetailsSource detailsSource =
            new WebAuthenticationDetailsSource();
    private BearerTokenResolver resolver = BearerTokenResolver.header();
    private AuthenticationEntryPoint entryPoint = new BearerTokenAuthenticationEntryPoint();
    private SecurityContextRepository contextRepository =
            new RequestAttributeSecurityContextRepository();

    public BearerTokenAuthenticationFilter(
            JwtDecoder decoder, Function<Jwt, AbstractAuthenticationToken> converter) {
        this.decoder = decoder;
        this.converter = converter;
    }

    public void setBearerTokenResolver(BearerTokenResolver resolver) {
        this.resolver = resolver;
    }

    public void setSecurityContextRepository(SecurityContextRepository contextRepository) {
        this.contextRepository = contextRepository;
    }

    public void setAuthenticationEntryPoint(AuthenticationEntryPoint entryPoint) {
        this.entryPoint = entryPoint;
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        String token;
        try {
            token = resolver.resolve(request);
        } catch (AuthenticationException e) {
            entryPoint.commence(request, response, e);
            return;
        }
        if (token == null) {
            chain.doFilter(request, response);
            return;
        }
        AbstractAuthenticationToken authentication;
        try {
            authentication = authenticate(token);
            authentication.setDetails(detailsSource.buildDetails(request));
        } catch (AuthenticationException e) {
            SecurityContextHolder.clearContext();
            if (e instanceof AuthenticationServiceException) {
                throw e;
            }
            entryPoint.commence(request, response, e);
            return;
        }
        SecurityContext context = SecurityContextHolder.createEmptyContext();
        context.setAuthentication(authentication);
        SecurityContextHolder.setContext(context);
        contextRepository.saveContext(context, request, response);
        chain.doFilter(request, response);
    }

    private AbstractAuthenticationToken authenticate(String token) {
        Jwt jwt;
        try {
            jwt = decoder.decode(token);
        } catch (BadJwtException e) {
            throw new InvalidBearerTokenException(e.getMessage(), e);
        } catch (JwtException e) {
            throw new AuthenticationServiceException(e.getMessage(), e);
        }
        AbstractAuthenticationToken authentication = converter.apply(jwt);
        if (authentication == null) {
            throw new AuthenticationServiceException("token cannot be null");
        }
        return authentication;
    }
}
