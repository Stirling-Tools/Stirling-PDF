package stirling.software.proprietary.security.configuration;

import java.util.List;

import jakarta.servlet.Filter;

import stirling.software.common.security.web.SecurityContextRepository;
import stirling.software.common.security.web.SessionAuthenticationStrategy;

/** An SSO protocol's filters (OAuth2 login, SAML 2 login) for the app security chain. */
public interface LoginProtocolFilters {

    /** Filters that send the browser to the identity provider. */
    List<Filter> requestFilters();

    /** Filters that complete a login from the identity provider's response. */
    List<Filter> responseFilters(
            SecurityContextRepository repository, SessionAuthenticationStrategy sessionStrategy);

    /** Paths Spring's {@code permitAll()} on the login configurer opened. */
    default List<String> permittedPaths() {
        return List.of();
    }
}
