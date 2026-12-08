package stirling.software.common.security.web;

import java.util.List;

/**
 * CDI beans that contribute security filter chains. Chains are built lazily on first request, so
 * providers can read runtime settings, as Spring built them at context refresh.
 */
public interface SecurityFilterChainProvider {

    List<SecurityFilterChain> securityFilterChains();
}
