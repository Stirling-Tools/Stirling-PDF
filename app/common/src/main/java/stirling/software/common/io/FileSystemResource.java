package stirling.software.common.io;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.nio.file.Files;
import java.nio.file.Path;

public class FileSystemResource implements Resource {

    private final Path path;

    public FileSystemResource(String path) {
        this(Path.of(path));
    }

    public FileSystemResource(File file) {
        this(file.toPath());
    }

    public FileSystemResource(Path path) {
        this.path = path;
    }

    public final String getPath() {
        return path.toString();
    }

    @Override
    public InputStream getInputStream() throws IOException {
        return Files.newInputStream(path);
    }

    @Override
    public boolean exists() {
        return Files.exists(path);
    }

    @Override
    public boolean isReadable() {
        return Files.isReadable(path) && !Files.isDirectory(path);
    }

    @Override
    public String getFilename() {
        Path name = path.getFileName();
        return name == null ? null : name.toString();
    }

    @Override
    public String getDescription() {
        return "file [" + path.toAbsolutePath() + "]";
    }

    @Override
    public long contentLength() throws IOException {
        return Files.size(path);
    }

    @Override
    public boolean isFile() {
        return true;
    }

    @Override
    public File getFile() {
        return path.toFile();
    }

    @Override
    public URL getURL() throws IOException {
        return path.toUri().toURL();
    }

    @Override
    public long lastModified() throws IOException {
        return Files.getLastModifiedTime(path).toMillis();
    }
}
