package stirling.software.common.service;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;

import org.springframework.web.multipart.MultipartFile;

/** Content read from storage, described the way the original upload was. */
class UploadCopy implements MultipartFile {

    private final MultipartFile stored;
    private final String name;
    private final String originalFilename;
    private final String contentType;

    UploadCopy(MultipartFile stored, MultipartFile original) {
        this.stored = stored;
        this.name = original.getName();
        this.originalFilename = original.getOriginalFilename();
        this.contentType = original.getContentType();
    }

    @Override
    public String getName() {
        return name;
    }

    @Override
    public String getOriginalFilename() {
        return originalFilename;
    }

    @Override
    public String getContentType() {
        return contentType;
    }

    @Override
    public boolean isEmpty() {
        return stored.isEmpty();
    }

    @Override
    public long getSize() {
        return stored.getSize();
    }

    @Override
    public byte[] getBytes() throws IOException {
        return stored.getBytes();
    }

    @Override
    public InputStream getInputStream() throws IOException {
        return stored.getInputStream();
    }

    @Override
    public void transferTo(File dest) throws IOException {
        stored.transferTo(dest);
    }
}
