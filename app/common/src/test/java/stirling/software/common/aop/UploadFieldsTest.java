package stirling.software.common.aop;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.web.multipart.MultipartFile;

import stirling.software.common.model.api.PDFFile;

class UploadFieldsTest {

    private static final MultipartFile UPLOAD = new MockMultipartFile("upload", new byte[] {1});
    private static final MultipartFile COPY = new MockMultipartFile("copy", new byte[] {1});

    @Test
    void replacesEveryUploadIncludingInheritedOnes() {
        StampRequest request = new StampRequest();
        request.setFileInput(UPLOAD);
        request.setStampImage(UPLOAD);
        request.setOverlays(new MultipartFile[] {UPLOAD, UPLOAD});
        request.setAttachments(List.of(UPLOAD));
        request.setNotes(List.of("kept"));

        UploadFields.replaceAll(request, upload -> COPY);

        assertThat(request.getFileInput()).isSameAs(COPY);
        assertThat(request.getStampImage()).isSameAs(COPY);
        assertThat(request.getOverlays()).containsExactly(COPY, COPY);
        assertThat(request.getAttachments()).containsExactly(COPY);
        assertThat(request.getNotes()).containsExactly("kept");
    }

    @Test
    void leavesMissingUploadsAndOtherArgumentsAlone() {
        StampRequest request = new StampRequest();

        UploadFields.replaceAll(request, upload -> COPY);
        UploadFields.replaceAll(new MockHttpServletRequest(), upload -> COPY);
        UploadFields.replaceAll("text", upload -> COPY);

        assertThat(request.getFileInput()).isNull();
        assertThat(request.getAttachments()).isNull();
    }

    public static class StampRequest extends PDFFile {
        private MultipartFile stampImage;
        private MultipartFile[] overlays;
        private List<MultipartFile> attachments;
        private List<String> notes;

        public MultipartFile getStampImage() {
            return stampImage;
        }

        public void setStampImage(MultipartFile stampImage) {
            this.stampImage = stampImage;
        }

        public MultipartFile[] getOverlays() {
            return overlays;
        }

        public void setOverlays(MultipartFile[] overlays) {
            this.overlays = overlays;
        }

        public List<MultipartFile> getAttachments() {
            return attachments;
        }

        public void setAttachments(List<MultipartFile> attachments) {
            this.attachments = attachments;
        }

        public List<String> getNotes() {
            return notes;
        }

        public void setNotes(List<String> notes) {
            this.notes = notes;
        }
    }
}
