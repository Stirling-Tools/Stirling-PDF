package stirling.software.SPDF.config;

import java.util.List;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.service.PdfMetricsService;
import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.MultipartRequests;
import stirling.software.common.web.mvc.HandlerInterceptor;

@ApplicationScoped
@Slf4j
@RequiredArgsConstructor
public class PdfMetricsInterceptor implements HandlerInterceptor {

    private static final String FILE_COUNT = PdfMetricsInterceptor.class.getName() + ".FILES";

    private final PdfMetricsService pdfMetricsService;

    // The parsed form is only reachable while the resource runs, so count files up front
    @Override
    public boolean preHandle(
            HttpServletRequest request, HttpServletResponse response, Object handler) {
        String type = request.getContentType();
        if (type != null && type.toLowerCase(java.util.Locale.ROOT).startsWith("multipart/")) {
            int fileCount = 0;
            for (List<MultipartFile> bucket : MultipartRequests.getMultiFileMap(request).values()) {
                fileCount += bucket.size();
            }
            request.setAttribute(FILE_COUNT, fileCount);
        }
        return true;
    }

    @Override
    public void afterCompletion(
            HttpServletRequest request,
            HttpServletResponse response,
            Object handler,
            Exception ex) {
        try {
            if (!pdfMetricsService.isEnabled()) {
                return;
            }
            if (!"POST".equalsIgnoreCase(request.getMethod()) || response.getStatus() >= 400) {
                return;
            }
            String path = request.getServletPath();
            if (path == null || path.isBlank()) {
                path = request.getRequestURI();
            }
            if (path == null || !path.contains("/api/v1/")) {
                return;
            }
            if (!(request.getAttribute(FILE_COUNT) instanceof Integer fileCount)) {
                return;
            }
            if (isFromEditor(request)) {
                return;
            }
            if (fileCount == 0) {
                return;
            }

            pdfMetricsService.recordOperation(fileCount);
        } catch (Exception e) {
            log.debug("Failed to record PDF metrics", e);
        }
    }

    // Editor traffic carries X-Browser-Id, or (if a proxy strips it) a logged-in user's JWT.
    // JWTs start "eyJ" and have two dots; API keys do not, so they still count as API.
    private boolean isFromEditor(HttpServletRequest request) {
        String browserId = request.getHeader("X-Browser-Id");
        if (browserId != null && !browserId.isBlank()) {
            return true;
        }
        String auth = request.getHeader("Authorization");
        if (auth == null || !auth.regionMatches(true, 0, "Bearer ", 0, 7)) {
            return false;
        }
        String token = auth.substring(7).trim();
        return token.startsWith("eyJ") && token.chars().filter(c -> c == '.').count() == 2;
    }
}
