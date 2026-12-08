package stirling.software.common.io;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.net.URISyntaxException;
import java.net.URL;

/** A resource on the thread context classpath; a leading {@code /} is ignored. */
public class ClassPathResource implements Resource {

    private final String path;
    private final ClassLoader classLoader;

    public ClassPathResource(String path) {
        this(path, null);
    }

    public ClassPathResource(String path, ClassLoader classLoader) {
        this.path = path.startsWith("/") ? path.substring(1) : path;
        this.classLoader = classLoader;
    }

    public final String getPath() {
        return path;
    }

    private ClassLoader loader() {
        if (classLoader != null) {
            return classLoader;
        }
        ClassLoader tccl = Thread.currentThread().getContextClassLoader();
        return tccl != null ? tccl : ClassPathResource.class.getClassLoader();
    }

    @Override
    public InputStream getInputStream() throws IOException {
        InputStream in = loader().getResourceAsStream(path);
        if (in == null) {
            throw new FileNotFoundException(
                    getDescription() + " cannot be opened because it does not exist");
        }
        return in;
    }

    @Override
    public boolean exists() {
        return loader().getResource(path) != null;
    }

    @Override
    public String getFilename() {
        int slash = path.lastIndexOf('/');
        return slash < 0 ? path : path.substring(slash + 1);
    }

    @Override
    public String getDescription() {
        return "class path resource [" + path + "]";
    }

    @Override
    public URL getURL() throws IOException {
        URL url = loader().getResource(path);
        if (url == null) {
            throw new FileNotFoundException(getDescription() + " does not exist");
        }
        return url;
    }

    @Override
    public boolean isFile() {
        URL url = loader().getResource(path);
        return url != null && "file".equals(url.getProtocol());
    }

    @Override
    public File getFile() throws IOException {
        URL url = getURL();
        if (!"file".equals(url.getProtocol())) {
            throw new FileNotFoundException(
                    getDescription() + " is not on the file system: " + url);
        }
        try {
            return new File(url.toURI());
        } catch (URISyntaxException e) {
            throw new FileNotFoundException(e.getMessage());
        }
    }
}
