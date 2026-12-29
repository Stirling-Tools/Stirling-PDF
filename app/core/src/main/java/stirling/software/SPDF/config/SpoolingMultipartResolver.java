package stirling.software.SPDF.config;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.springframework.web.multipart.MultipartException;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.multipart.MultipartHttpServletRequest;
import org.springframework.web.multipart.support.StandardMultipartHttpServletRequest;
import org.springframework.web.multipart.support.StandardServletMultipartResolver;

import jakarta.servlet.http.HttpServletRequest;

import stirling.software.common.util.FileBackedMultipartFile;

/**
 * Moves each multipart upload out of the servlet container's temp directory once, then exposes it
 * as a {@link FileBackedMultipartFile}. Controllers can read the file repeatedly, pass it to
 * libraries as a path, or transfer it without paying a second full-file copy.
 */
public class SpoolingMultipartResolver extends StandardServletMultipartResolver {

    @Override
    public MultipartHttpServletRequest resolveMultipart(HttpServletRequest request)
            throws MultipartException {
        return new SpoolingMultipartHttpServletRequest(request);
    }

    @Override
    public void cleanupMultipart(MultipartHttpServletRequest request) {
        if (request instanceof SpoolingMultipartHttpServletRequest spooling) {
            spooling.cleanupSpooledFiles();
        }
        super.cleanupMultipart(request);
    }

    private static final class SpoolingMultipartHttpServletRequest
            extends StandardMultipartHttpServletRequest {

        private final List<FileBackedMultipartFile> spooledFiles = new ArrayList<>();

        SpoolingMultipartHttpServletRequest(HttpServletRequest request) {
            super(request);
            try {
                wrapUploadedFiles();
            } catch (IOException | RuntimeException e) {
                cleanupSpooledFiles();
                throw new MultipartException("Failed to spool multipart upload", e);
            }
        }

        private void wrapUploadedFiles() throws IOException {
            MultiValueMap<String, MultipartFile> originalFiles = getMultipartFiles();
            if (originalFiles == null || originalFiles.isEmpty()) {
                return;
            }
            MultiValueMap<String, MultipartFile> wrappedFiles =
                    new LinkedMultiValueMap<>(originalFiles.size());
            for (Map.Entry<String, List<MultipartFile>> entry : originalFiles.entrySet()) {
                for (MultipartFile file : entry.getValue()) {
                    FileBackedMultipartFile spooled = FileBackedMultipartFile.spool(file, ".tmp");
                    spooledFiles.add(spooled);
                    wrappedFiles.add(entry.getKey(), spooled);
                }
            }
            setMultipartFiles(wrappedFiles);
        }

        void cleanupSpooledFiles() {
            for (FileBackedMultipartFile file : spooledFiles) {
                try {
                    file.close();
                } catch (IOException ignored) {
                }
            }
            spooledFiles.clear();
        }
    }
}
