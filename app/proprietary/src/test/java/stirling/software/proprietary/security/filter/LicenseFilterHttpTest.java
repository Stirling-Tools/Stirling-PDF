package stirling.software.proprietary.security.filter;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import jakarta.servlet.Filter;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import stirling.software.common.annotations.Ordered;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.security.web.DefaultSecurityFilterChain;
import stirling.software.common.security.web.FilterChainProxy;
import stirling.software.common.security.web.RequestMatcher;
import stirling.software.common.security.web.SecurityFilterChain;
import stirling.software.common.security.web.SecurityFilterChainProvider;
import stirling.software.common.security.web.StrictHttpFirewall;
import stirling.software.common.service.LicenseServiceInterface;
import stirling.software.proprietary.security.configuration.ee.DatabaseLicenseGuard;
import stirling.software.proprietary.testsupport.MockEnvironment;
import stirling.software.proprietary.testsupport.ReflectionTestUtils;
import stirling.software.proprietary.testsupport.forkb.Filters;
import stirling.software.proprietary.testsupport.forkb.Instances;
import stirling.software.proprietary.testsupport.web.MockFilterChain;
import stirling.software.proprietary.testsupport.web.MockHttpServletRequest;
import stirling.software.proprietary.testsupport.web.MockHttpServletResponse;

/**
 * Exercises servlet registration order against a security chain that terminates SAML requests. The
 * filters run in {@link Ordered} order, as main's OrderedFilterChain registers them.
 */
class LicenseFilterHttpTest {
    private final LicenseServiceInterface license = mock(LicenseServiceInterface.class);
    private final ApplicationProperties properties = new ApplicationProperties();
    private List<Filter> servletFilters;

    @BeforeEach
    void reset() {
        when(license.isRunningProOrHigher()).thenReturn(false);
        properties.getSystem().setDatasource(new ApplicationProperties.Datasource());

        // The security chain ends every request: 302 for SAML, 204 otherwise.
        Filter terminating =
                (req, res, chain) -> {
                    String uri = ((HttpServletRequest) req).getRequestURI();
                    ((HttpServletResponse) res).setStatus(uri.contains("saml2") ? 302 : 204);
                };
        SecurityFilterChain permitAll =
                new DefaultSecurityFilterChain(
                        "permit-all", 0, RequestMatcher.any(), List.of(terminating));
        SecurityFilterChainProvider provider = () -> List.of(permitAll);
        FilterChainProxy proxy = new FilterChainProxy();
        ReflectionTestUtils.setField(proxy, "providers", Instances.of(provider));
        ReflectionTestUtils.setField(proxy, "firewalls", Instances.<StrictHttpFirewall>of(null));

        DatabaseLicenseGuard guard =
                new DatabaseLicenseGuard(properties, license, new MockEnvironment());
        List<Filter> filters =
                new ArrayList<>(
                        List.of(
                                proxy,
                                new DatabaseLicenseFilter(guard),
                                new EnterpriseEndpointFilter(license)));
        filters.sort(Comparator.comparingInt(Ordered::of));
        servletFilters = filters;
    }

    private int request(String method, String path) throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest(method, path);
        MockHttpServletResponse response = new MockHttpServletResponse();
        Filters.run(servletFilters, request, response, new MockFilterChain());
        return response.getStatus();
    }

    @Test
    void samlHandshakeCanIdentifyGrandfatheredUsersWithoutAPaidPlan() throws Exception {
        for (String path :
                new String[] {
                    "/saml2/authenticate/company",
                    "/saml2/metadata/company",
                    "/login/saml2/sso/company"
                }) {
            assertThat(request("GET", path)).isEqualTo(302);
            when(license.isRunningProOrHigher()).thenReturn(true);
            assertThat(request("GET", path)).isEqualTo(302);
            when(license.isRunningProOrHigher()).thenReturn(false);
        }
    }

    @Test
    void externalDatabaseAllowsRecoveryThenUnlocksAfterTeamActivation() throws Exception {
        properties.getSystem().getDatasource().setEnableCustomDatabase(true);
        assertThat(request("POST", "/api/v1/misc/compress-pdf")).isEqualTo(402);
        assertThat(request("POST", "/api/v1/account-link/connect/start")).isEqualTo(204);
        assertThat(request("POST", "/api/v1/user/change-password-on-login")).isEqualTo(204);
        assertThat(request("POST", "/api/v1/admin/license/resync")).isEqualTo(204);
        assertThat(request("GET", "/api/v1/files/existing")).isEqualTo(204);
        when(license.isRunningProOrHigher()).thenReturn(true);
        assertThat(request("POST", "/api/v1/misc/compress-pdf")).isEqualTo(204);
        when(license.isRunningProOrHigher()).thenReturn(false);
        assertThat(request("POST", "/api/v1/misc/compress-pdf")).isEqualTo(402);
    }

    @Test
    void percentEncodedPathsAreGatedLikeThePlainPath() throws Exception {
        assertThat(request("GET", "/actuator/prometheus")).isEqualTo(404);
        assertThat(request("GET", "/%61ctuator/prometheus")).isEqualTo(404);
        assertThat(request("GET", "/%61ctuator/health")).isEqualTo(204);
        properties.getSystem().getDatasource().setEnableCustomDatabase(true);
        assertThat(request("POST", "/%61pi/v1/misc/compress-pdf")).isEqualTo(402);
        assertThat(request("POST", "/api/v1/misc/%63ompress-pdf")).isEqualTo(402);
        assertThat(request("POST", "/api/v1/account-link/connect/st%61rt")).isEqualTo(204);
    }
}
