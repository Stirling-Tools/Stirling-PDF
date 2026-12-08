package stirling.software.proprietary.testsupport.forka.mvc;

import stirling.software.proprietary.testsupport.web.MockHttpServletRequest;
import stirling.software.proprietary.testsupport.web.MockHttpServletResponse;

/** Request/response pair of one performed call. */
public final class MvcResult {

    private final MockHttpServletRequest request;
    private final MockHttpServletResponse response;

    MvcResult(MockHttpServletRequest request, MockHttpServletResponse response) {
        this.request = request;
        this.response = response;
    }

    public MockHttpServletRequest getRequest() {
        return request;
    }

    public MockHttpServletResponse getResponse() {
        return response;
    }
}
