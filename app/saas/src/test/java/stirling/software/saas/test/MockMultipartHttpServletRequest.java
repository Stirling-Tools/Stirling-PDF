package stirling.software.saas.test;

import stirling.software.common.web.LinkedMultiValueMap;
import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.MultipartRequests;

/** Multipart request whose files MultipartRequests.getMultiFileMap reads from its attribute cache. */
public class MockMultipartHttpServletRequest extends MockHttpServletRequest {

    private static final String FILES_ATTR = MultipartRequests.class.getName() + ".FILES";

    private final LinkedMultiValueMap<String, MultipartFile> files = new LinkedMultiValueMap<>();

    public MockMultipartHttpServletRequest() {
        setMethod("POST");
        setContentType("multipart/form-data");
        setAttribute(FILES_ATTR, files);
    }

    public void addFile(MultipartFile file) {
        files.add(file.getName(), file);
    }
}
