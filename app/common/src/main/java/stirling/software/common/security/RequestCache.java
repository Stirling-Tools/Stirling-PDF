package stirling.software.common.security;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

public interface RequestCache {

    void saveRequest(HttpServletRequest request, HttpServletResponse response);

    SavedRequest getRequest(HttpServletRequest request, HttpServletResponse response);

    void removeRequest(HttpServletRequest request, HttpServletResponse response);
}
