package stirling.software.SPDF.config;

import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import stirling.software.SPDF.service.PdfMetricsService;
import stirling.software.SPDF.testutil.FakeHttpServletRequest;
import stirling.software.common.web.LinkedMultiValueMap;
import stirling.software.common.web.MultiValueMap;
import stirling.software.common.web.MultipartFile;

class PdfMetricsInterceptorTest {

    private PdfMetricsService service;
    private PdfMetricsInterceptor interceptor;

    @BeforeEach
    void setUp() {
        service = mock(PdfMetricsService.class);
        when(service.isEnabled()).thenReturn(true);
        interceptor = new PdfMetricsInterceptor(service);
    }

    // Parsed parts are cached on this attribute by MultipartRequests during the request
    private static final String FILES_ATTR = "stirling.software.common.web.MultipartRequests.FILES";

    private HttpServletRequest editRequest(int fileParts, String... headers) {
        FakeHttpServletRequest request =
                new FakeHttpServletRequest("POST", "/api/v1/general/rotate-pdf");
        request.setContentType("multipart/form-data; boundary=x");
        for (int i = 0; i + 1 < headers.length; i += 2) {
            request.addHeader(headers[i], headers[i + 1]);
        }
        MultiValueMap<String, MultipartFile> files = new LinkedMultiValueMap<>();
        for (int i = 0; i < fileParts; i++) {
            files.add("fileInput", mock(MultipartFile.class));
        }
        request.setAttribute(FILES_ATTR, files);
        interceptor.preHandle(request, mock(HttpServletResponse.class), null);
        return request;
    }

    private HttpServletResponse response(int status, String contentType) {
        HttpServletResponse response = mock(HttpServletResponse.class);
        when(response.getStatus()).thenReturn(status);
        when(response.getContentType()).thenReturn(contentType);
        return response;
    }

    @Test
    void apiRequestIsCounted() {
        interceptor.afterCompletion(editRequest(1), response(200, "application/pdf"), null, null);
        verify(service).recordOperation(1);
    }

    @Test
    void countsEveryFilePartUnderOneFieldName() {
        interceptor.afterCompletion(editRequest(3), response(200, "application/pdf"), null, null);
        verify(service).recordOperation(3);
    }

    @Test
    void countsRegardlessOfResponseType() {
        interceptor.afterCompletion(editRequest(1), response(200, "application/json"), null, null);
        verify(service).recordOperation(1);
    }

    @Test
    void editorRequestWithBrowserIdIsNotCounted() {
        interceptor.afterCompletion(
                editRequest(1, "X-Browser-Id", "abc-123"),
                response(200, "application/pdf"),
                null,
                null);
        verify(service, never()).recordOperation(anyInt());
    }

    @Test
    void editorJwtWithoutBrowserIdIsNotCounted() {
        interceptor.afterCompletion(
                editRequest(1, "Authorization", "Bearer eyJhbG.eyJzdWI.sig"),
                response(200, "application/pdf"),
                null,
                null);
        verify(service, never()).recordOperation(anyInt());
    }

    @Test
    void bearerApiKeyIsCounted() {
        interceptor.afterCompletion(
                editRequest(1, "Authorization", "Bearer sk-not-a-jwt-key"),
                response(200, "application/pdf"),
                null,
                null);
        verify(service).recordOperation(1);
    }

    @Test
    void errorResponseIsNotCounted() {
        interceptor.afterCompletion(editRequest(1), response(500, "application/pdf"), null, null);
        verify(service, never()).recordOperation(anyInt());
    }
}
