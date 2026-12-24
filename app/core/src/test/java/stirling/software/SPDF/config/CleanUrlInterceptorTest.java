package stirling.software.SPDF.config;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

class CleanUrlInterceptorTest {

    private CleanUrlInterceptor interceptor;
    private HttpServletRequest request;
    private HttpServletResponse response;

    @BeforeEach
    void setUp() {
        interceptor = new CleanUrlInterceptor();
        request = mock(HttpServletRequest.class);
        response = mock(HttpServletResponse.class);
    }

    @Test
    void preHandleAllowsApiEndpoints() throws Exception {
        when(request.getRequestURI()).thenReturn("/api/v1/some-endpoint");
        when(request.getQueryString()).thenReturn("foo=bar&baz=qux");
        assertTrue(interceptor.preHandle(request, response, new Object()));
    }

    @Test
    void preHandleAllowsRequestWithNoQueryString() throws Exception {
        when(request.getRequestURI()).thenReturn("/some-page");
        when(request.getQueryString()).thenReturn(null);
        assertTrue(interceptor.preHandle(request, response, new Object()));
    }

    @Test
    void preHandleAllowsEmptyQueryString() throws Exception {
        when(request.getRequestURI()).thenReturn("/some-page");
        when(request.getQueryString()).thenReturn("");
        assertTrue(interceptor.preHandle(request, response, new Object()));
    }

    @Test
    void preHandleAllowsOnlyAllowedParams() throws Exception {
        when(request.getRequestURI()).thenReturn("/some-page");
        when(request.getQueryString()).thenReturn("lang=en");
        assertTrue(interceptor.preHandle(request, response, new Object()));
    }

    @Test
    void shareLinksKeepTheirActionOnly() throws Exception {
        when(request.getContextPath()).thenReturn("");
        when(request.getRequestURI()).thenReturn("/share/00dcac3a-fc7a-4989-9c4f-97745484d62f");
        when(request.getQueryString()).thenReturn("action=download");
        assertTrue(interceptor.preHandle(request, response, new Object()));

        when(request.getRequestURI()).thenReturn("/some-page");
        assertFalse(interceptor.preHandle(request, response, new Object()));
    }

    @Test
    void mcpOAuthPagesKeepEveryProtocolParameter() throws Exception {
        when(request.getContextPath()).thenReturn("");
        when(request.getRequestURI()).thenReturn("/oauth/authorize");
        when(request.getQueryString())
                .thenReturn(
                        "client_id=c&redirect_uri=https%3A%2F%2Fchatgpt.com%2Fcb&state=s"
                                + "&code_challenge=x&code_challenge_method=S256");
        assertTrue(interceptor.preHandle(request, response, new Object()));

        when(request.getRequestURI()).thenReturn("/oauth/consent");
        when(request.getQueryString()).thenReturn("authorization_id=abc");
        assertTrue(interceptor.preHandle(request, response, new Object()));

        // Spring's own /oauth2 login paths are not exempt.
        when(request.getRequestURI()).thenReturn("/oauth2/authorization/google");
        assertFalse(interceptor.preHandle(request, response, new Object()));
    }

    @Test
    void samlLogoutKeepsItsRelayState() throws Exception {
        // Stripping RelayState sent SAML logout users to a 400 instead of the IdP
        when(request.getContextPath()).thenReturn("");
        when(request.getRequestURI()).thenReturn("/saml2/logout/send");
        when(request.getQueryString()).thenReturn("RelayState=cecca662-01d0-46a6");
        assertTrue(interceptor.preHandle(request, response, new Object()));
    }

    @Test
    void preHandleRedirectsWhenDisallowedParamsPresent() throws Exception {
        when(request.getRequestURI()).thenReturn("/some-page");
        when(request.getContextPath()).thenReturn("");
        when(request.getQueryString()).thenReturn("lang=en&evil=malicious");
        assertFalse(interceptor.preHandle(request, response, new Object()));
        verify(response).sendRedirect(contains("lang=en"));
    }

    @Test
    void preHandleRedirectsStrippingAllDisallowedParams() throws Exception {
        when(request.getRequestURI()).thenReturn("/ctx/page");
        when(request.getContextPath()).thenReturn("/ctx");
        when(request.getQueryString()).thenReturn("unknown=bad");
        assertFalse(interceptor.preHandle(request, response, new Object()));
        verify(response).sendRedirect(eq("/ctx/page?"));
    }

    @Test
    void preHandleAllowsMultipleAllowedParams() throws Exception {
        when(request.getRequestURI()).thenReturn("/page");
        when(request.getQueryString()).thenReturn("lang=en&endpoint=test&page=1");
        assertTrue(interceptor.preHandle(request, response, new Object()));
    }

    @Test
    void preHandleStripsDisallowedBareFlag() throws Exception {
        when(request.getRequestURI()).thenReturn("/page");
        when(request.getContextPath()).thenReturn("");
        when(request.getQueryString()).thenReturn("lang=en&malformed");
        assertFalse(interceptor.preHandle(request, response, new Object()));
        verify(response).sendRedirect("/page?lang=en");
    }

    @ParameterizedTest
    @ValueSource(strings = {"all", "all=", "all=1", "all=true", "lang=en&all"})
    void preHandleKeepsShowAllLoginFlag(String queryString) throws Exception {
        when(request.getRequestURI()).thenReturn("/login");
        when(request.getContextPath()).thenReturn("");
        when(request.getQueryString()).thenReturn(queryString);
        assertTrue(interceptor.preHandle(request, response, new Object()));
        verify(response, never()).sendRedirect(anyString());
    }

    @Test
    void preHandleKeepsBareAllowedFlagWhenStrippingOthers() throws Exception {
        when(request.getRequestURI()).thenReturn("/login");
        when(request.getContextPath()).thenReturn("");
        when(request.getQueryString()).thenReturn("all&evil=malicious");
        assertFalse(interceptor.preHandle(request, response, new Object()));
        verify(response).sendRedirect("/login?all");
    }

    @Test
    void preHandleStripsParamWithMultipleEqualsSigns() throws Exception {
        when(request.getRequestURI()).thenReturn("/page");
        when(request.getContextPath()).thenReturn("");
        when(request.getQueryString()).thenReturn("lang=en&page=1=2");
        assertFalse(interceptor.preHandle(request, response, new Object()));
        verify(response).sendRedirect("/page?lang=en");
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "https://untrusted.invalid/path",
                "http://untrusted.invalid",
                "//untrusted.invalid/path",
                "///untrusted.invalid/path",
                "/\\untrusted.invalid/path",
                "\\\\untrusted.invalid/path",
                "\t//untrusted.invalid/path",
                "/\t/untrusted.invalid/path",
                "/\r\n/untrusted.invalid/path",
                "javascript:alert(1)",
                "settings"
            })
    void rejectsUnsafeRedirectTargets(String requestUri) throws Exception {
        when(request.getRequestURI()).thenReturn(requestUri);
        when(request.getContextPath()).thenReturn("");
        when(request.getQueryString()).thenReturn("unknown=discard");

        assertFalse(interceptor.preHandle(request, response, new Object()));

        verify(response).sendError(HttpServletResponse.SC_BAD_REQUEST);
        verify(response, never()).sendRedirect(anyString());
    }

    @ParameterizedTest
    @ValueSource(strings = {"/", "/folder%20name/page", "/caf%C3%A9"})
    void preservesLocalPathsAndEncodedQueryValues(String requestUri) throws Exception {
        String fileUrl = "https%3A%2F%2Fexample.invalid%2Fdocument.pdf";
        when(request.getRequestURI()).thenReturn(requestUri);
        when(request.getContextPath()).thenReturn("");
        when(request.getQueryString()).thenReturn("file=" + fileUrl + "&unknown=discard");

        assertFalse(interceptor.preHandle(request, response, new Object()));

        verify(response).sendRedirect(requestUri + "?file=" + fileUrl);
        verify(response, never()).sendError(anyInt());
    }

    @Test
    void postHandleDoesNotThrow() {
        assertDoesNotThrow(() -> interceptor.postHandle(request, response, new Object(), null));
    }

    @Test
    void afterCompletionDoesNotThrow() {
        assertDoesNotThrow(
                () -> interceptor.afterCompletion(request, response, new Object(), null));
    }
}
