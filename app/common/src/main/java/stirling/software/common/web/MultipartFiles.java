package stirling.software.common.web;

import java.util.ArrayList;
import java.util.List;

import org.jboss.resteasy.reactive.multipart.FileUpload;

/** Converts request-bound {@link FileUpload}s into {@link MultipartFile}s. */
public final class MultipartFiles {

    private MultipartFiles() {}

    /** Returns {@code null} for a {@code null} upload. */
    public static MultipartFile of(FileUpload upload) {
        if (upload == null || upload instanceof MultipartFile) {
            return (MultipartFile) upload;
        }
        return new FileUploadMultipartFile(upload);
    }

    /** Returns {@code null} for a {@code null} list; preserves order. */
    public static List<MultipartFile> of(List<? extends FileUpload> uploads) {
        if (uploads == null) {
            return null;
        }
        List<MultipartFile> files = new ArrayList<>(uploads.size());
        for (FileUpload upload : uploads) {
            files.add(of(upload));
        }
        return files;
    }

    public static MultipartFile[] of(FileUpload[] uploads) {
        if (uploads == null) {
            return null;
        }
        MultipartFile[] files = new MultipartFile[uploads.length];
        for (int i = 0; i < uploads.length; i++) {
            files[i] = of(uploads[i]);
        }
        return files;
    }
}
