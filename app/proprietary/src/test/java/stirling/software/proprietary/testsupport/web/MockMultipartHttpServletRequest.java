package stirling.software.proprietary.testsupport.web;

import java.util.List;

import stirling.software.common.web.LinkedMultiValueMap;
import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.MultipartRequests;

/** Multipart POST whose files are seeded where {@link MultipartRequests} caches parsed parts. */
public class MockMultipartHttpServletRequest extends MockHttpServletRequest {

    private static final String FILES_ATTR = MultipartRequests.class.getName() + ".FILES";

    private final LinkedMultiValueMap<String, MultipartFile> files = new LinkedMultiValueMap<>();

    public MockMultipartHttpServletRequest() {
        super("POST", "");
        setContentType("multipart/form-data");
        setAttribute(FILES_ATTR, files);
    }

    public void addFile(MultipartFile file) {
        files.add(file.getName(), file);
    }

    public MultipartFile getFile(String name) {
        return files.getFirst(name);
    }

    public List<MultipartFile> getFiles(String name) {
        return files.getOrDefault(name, List.of());
    }
}
