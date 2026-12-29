package stirling.software.common.util;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.mock.web.MockMultipartFile;

class FileBackedMultipartFileTest {

    @TempDir Path tempDir;

    @Test
    void transfersWithoutConsumingTheUpload() throws Exception {
        byte[] content = "pdf bytes".getBytes(StandardCharsets.UTF_8);
        MockMultipartFile upload =
                new MockMultipartFile("file", "sample.pdf", "application/pdf", content);
        Path destination = tempDir.resolve("destination.pdf");

        try (FileBackedMultipartFile backed = FileBackedMultipartFile.spool(upload, ".pdf")) {
            Path source = backed.getPath();
            backed.transferTo(destination);

            assertThat(backed.getBytes()).containsExactly(content);
            assertThat(Files.readAllBytes(destination)).containsExactly(content);
            assertThat(source).isNotEqualTo(destination);
        }
    }

    @Test
    void closeDeletesTheBackingFileButNotALinkedDestination() throws Exception {
        byte[] content = "pdf bytes".getBytes(StandardCharsets.UTF_8);
        MockMultipartFile upload =
                new MockMultipartFile("file", "sample.pdf", "application/pdf", content);
        Path destination = tempDir.resolve("destination.pdf");

        FileBackedMultipartFile backed = FileBackedMultipartFile.spool(upload, ".pdf");
        Path source = backed.getPath();
        backed.transferTo(destination);
        backed.close();

        assertThat(Files.exists(source)).isFalse();
        assertThat(Files.readAllBytes(destination)).containsExactly(content);
    }
}
