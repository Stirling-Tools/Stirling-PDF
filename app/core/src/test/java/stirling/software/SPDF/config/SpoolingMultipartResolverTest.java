package stirling.software.SPDF.config;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockPart;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.multipart.MultipartHttpServletRequest;

import stirling.software.common.util.FileBackedMultipartFile;

class SpoolingMultipartResolverTest {

    private final SpoolingMultipartResolver resolver = new SpoolingMultipartResolver();

    @Test
    void wrapsUploadedFilesInAFileBackedRequestAndCleansThemUp() throws Exception {
        byte[] content = "pdf bytes".getBytes(StandardCharsets.UTF_8);
        MockHttpServletRequest request = new MockHttpServletRequest("POST", "/upload");
        request.setContentType("multipart/form-data; boundary=test");
        request.addPart(
                new MockPart("file", "sample.pdf", content, MediaType.APPLICATION_PDF) {
                    @Override
                    public void write(String fileName) throws java.io.IOException {
                        Files.write(Path.of(fileName), content);
                    }

                    @Override
                    public void delete() {}
                });

        MultipartHttpServletRequest resolved = resolver.resolveMultipart(request);
        MultipartFile upload = resolved.getFile("file");

        assertThat(upload).isInstanceOf(FileBackedMultipartFile.class);
        FileBackedMultipartFile backed = (FileBackedMultipartFile) upload;
        assertThat(Files.exists(backed.getPath())).isTrue();
        assertThat(upload.getBytes()).containsExactly(content);
        assertThat(upload.getBytes()).containsExactly(content);

        Path path = backed.getPath();
        resolver.cleanupMultipart(resolved);

        assertThat(Files.exists(path)).isFalse();
    }
}
