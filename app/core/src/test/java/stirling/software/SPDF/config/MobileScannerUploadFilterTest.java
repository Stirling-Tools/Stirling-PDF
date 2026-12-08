package stirling.software.SPDF.config;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import jakarta.servlet.FilterChain;

import stirling.software.SPDF.testutil.FakeHttpServletRequest;
import stirling.software.SPDF.testutil.FakeHttpServletResponse;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.service.MobileScannerService;

class MobileScannerUploadFilterTest {

    private static final long ROOM = 10L * 1024 * 1024;
    private static final long OVERHEAD = 1024 * 1024;

    private final MobileScannerService service = mock(MobileScannerService.class);
    private final ApplicationProperties properties = new ApplicationProperties();
    private final FilterChain chain = mock(FilterChain.class);
    private final MobileScannerUploadFilter filter =
            new MobileScannerUploadFilter(service, properties);

    @BeforeEach
    void setUp() {
        properties.getSystem().setEnableMobileScanner(true);
        when(service.remainingSessionBytes(any())).thenReturn(-1L);
        when(service.remainingSessionBytes("live")).thenReturn(ROOM);
    }

    @Test
    void passesUploadToLiveSessionWithinLimit() throws Exception {
        FakeHttpServletResponse response = run(upload("live", 1024));

        assertEquals(200, response.getStatus());
        verify(chain).doFilter(any(), any());
    }

    @Test
    void rejectsUnknownSessionBeforeReadingBody() throws Exception {
        FakeHttpServletResponse response = run(upload("unknown", 1024));

        assertEquals(400, response.getStatus());
        verify(chain, never()).doFilter(any(), any());
    }

    @Test
    void rejectsBodyLargerThanTheSessionsRemainingRoom() throws Exception {
        FakeHttpServletResponse response = run(upload("live", ROOM + OVERHEAD + 1));

        assertEquals(413, response.getStatus());
        verify(chain, never()).doFilter(any(), any());
    }

    @Test
    void allowsMultipartOverheadOnTopOfTheRemainingRoom() throws Exception {
        assertEquals(200, run(upload("live", ROOM + OVERHEAD)).getStatus());
    }

    @Test
    void rejectsBodyWithoutContentLength() throws Exception {
        FakeHttpServletResponse response = run(upload("live", -1));

        assertEquals(411, response.getStatus());
        verify(chain, never()).doFilter(any(), any());
    }

    @Test
    void handlesContextPath() throws Exception {
        FakeHttpServletRequest request = upload("unknown", 1024);
        request.setContextPath("/app");
        request.setRequestURI("/app/api/v1/mobile-scanner/upload/unknown");

        assertEquals(400, run(request).getStatus());
    }

    @Test
    void ignoresOtherRequests() throws Exception {
        FakeHttpServletRequest get =
                new FakeHttpServletRequest("GET", "/api/v1/mobile-scanner/upload/unknown");
        FakeHttpServletRequest other =
                new FakeHttpServletRequest("POST", "/api/v1/mobile-scanner/create-session/x");

        assertEquals(200, run(get).getStatus());
        assertEquals(200, run(other).getStatus());
    }

    @Test
    void leavesDisabledFeatureToTheController() throws Exception {
        properties.getSystem().setEnableMobileScanner(false);
        properties.getSystem().setEnableMobileSignature(false);

        assertEquals(200, run(upload("unknown", 1024)).getStatus());
        verify(chain).doFilter(any(), any());
    }

    private static FakeHttpServletRequest upload(String sessionId, long contentLength) {
        // Large bodies are only declared, never materialised.
        FakeHttpServletRequest request =
                new FakeHttpServletRequest("POST", "/api/v1/mobile-scanner/upload/" + sessionId);
        request.setContentLength(contentLength);
        return request;
    }

    private FakeHttpServletResponse run(FakeHttpServletRequest request) throws Exception {
        FakeHttpServletResponse response = new FakeHttpServletResponse();
        filter.doFilter(request, response, chain);
        return response;
    }
}
