package stirling.software.SPDF.config;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import stirling.software.SPDF.controller.web.ReactRoutingController;
import stirling.software.SPDF.testutil.ReflectionTestUtils;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.ResponseEntity;

/** Runs the interceptor then the SPA controller, the way a request flows through the app. */
class CleanUrlInterceptorMvcTest {

    private static final String BROWSER_STATE = "a".repeat(64);
    private static final String SPA_HTML = "<html><body>Stirling PDF</body></html>";

    private ReactRoutingController controller;
    private CleanUrlInterceptor interceptor;

    /** Outcome of one request: either a redirect location or the SPA response. */
    private record Result(String redirectedUrl, ResponseEntity<String> response) {}

    @BeforeEach
    void setUp() {
        controller = new ReactRoutingController();
        ReflectionTestUtils.setField(controller, "contextPath", "/");
        ReflectionTestUtils.setField(controller, "cachedIndexHtml", SPA_HTML);
        ReflectionTestUtils.setField(controller, "indexHtmlExists", true);
        interceptor = new CleanUrlInterceptor();
    }

    private Result get(String contextPath, String pathAndQuery) throws Exception {
        int q = pathAndQuery.indexOf('?');
        String uri = q < 0 ? pathAndQuery : pathAndQuery.substring(0, q);
        String query = q < 0 ? null : pathAndQuery.substring(q + 1);
        HttpServletRequest request = mock(HttpServletRequest.class);
        when(request.getRequestURI()).thenReturn(uri);
        when(request.getContextPath()).thenReturn(contextPath);
        when(request.getQueryString()).thenReturn(query);
        HttpServletResponse response = mock(HttpServletResponse.class);

        if (!interceptor.preHandle(request, response, controller)) {
            ArgumentCaptor<String> location = ArgumentCaptor.forClass(String.class);
            verify(response).sendRedirect(location.capture());
            return new Result(location.getValue(), null);
        }
        verify(response, never()).sendRedirect(org.mockito.ArgumentMatchers.anyString());
        String[] segments = uri.substring(contextPath.length() + 1).split("/");
        ResponseEntity<String> body =
                segments.length == 1
                        ? controller.forwardRootPaths(request, segments[0])
                        : controller.forwardNestedPaths(request, segments[0], segments[1]);
        return new Result(null, body);
    }

    private static void assertServesSpa(Result result) {
        assertThat(result.redirectedUrl()).isNull();
        assertThat(result.response().getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(
                        result.response()
                                .getHeaders()
                                .getContentType()
                                .isCompatibleWith(MediaType.TEXT_HTML))
                .isTrue();
        assertThat(result.response().getBody()).isEqualTo(SPA_HTML);
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "/stirling", "/stirling/nested"})
    void servesAccountLinkCallbackWithoutStrippingBrowserState(String contextPath)
            throws Exception {
        assertServesSpa(
                get(contextPath, contextPath + "/account-link/callback?state=" + BROWSER_STATE));
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "/stirling", "/stirling/nested"})
    void callbackCleaningPreservesBrowserStateAndContextPath(String contextPath) throws Exception {
        String callbackPath = contextPath + "/account-link/callback";
        String cleanedUrl = callbackPath + "?state=" + BROWSER_STATE;

        Result redirect = get(contextPath, cleanedUrl + "&unexpected=discard");
        assertThat(redirect.redirectedUrl()).isEqualTo(cleanedUrl);

        assertServesSpa(get(contextPath, cleanedUrl));
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "/settings",
                "/settings/account-link",
                "/account-link/other",
                "/other/callback"
            })
    void stateRemainsDisallowedOutsideAccountLinkCallback(String path) throws Exception {
        Result result = get("", path + "?state=" + BROWSER_STATE);
        assertThat(result.redirectedUrl()).isEqualTo(path + "?");
    }

    @ParameterizedTest
    @ValueSource(strings = {"?all", "?all=", "?all=1", "?all=true", "?lang=en&all", "?all&lang=en"})
    void servesLoginShowAllWithoutRedirect(String query) throws Exception {
        for (String contextPath : new String[] {"", "/stirling", "/stirling/nested"}) {
            assertServesSpa(get(contextPath, contextPath + "/login" + query));
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "/stirling", "/stirling/nested"})
    void loginCleaningKeepsShowAllFlagAndContextPath(String contextPath) throws Exception {
        String loginPath = contextPath + "/login";

        Result result = get(contextPath, loginPath + "?all&evil=x&lang=en&flag");
        assertThat(result.redirectedUrl()).isEqualTo(loginPath + "?all&lang=en");
    }
}
