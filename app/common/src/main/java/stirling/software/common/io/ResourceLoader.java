package stirling.software.common.io;

import java.io.IOException;
import java.net.JarURLConnection;
import java.net.URL;
import java.net.URLConnection;
import java.nio.file.DirectoryStream;
import java.nio.file.FileSystems;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.PathMatcher;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.jar.JarEntry;
import java.util.jar.JarFile;

import jakarta.enterprise.context.ApplicationScoped;

/**
 * Resolves {@code classpath:} and {@code file:} locations, including a glob in the last path
 * segment ({@code classpath:static/fonts/*.woff2}).
 */
@ApplicationScoped
public class ResourceLoader {

    public static final String CLASSPATH_PREFIX = "classpath:";
    public static final String FILE_PREFIX = "file:";

    public Resource getResource(String location) {
        if (location.startsWith(CLASSPATH_PREFIX)) {
            return new ClassPathResource(location.substring(CLASSPATH_PREFIX.length()));
        }
        if (location.startsWith(FILE_PREFIX)) {
            return new FileSystemResource(location.substring(FILE_PREFIX.length()));
        }
        return new ClassPathResource(location);
    }

    public Resource[] getResources(String pattern) throws IOException {
        String path;
        boolean classpath;
        if (pattern.startsWith(CLASSPATH_PREFIX)) {
            path = pattern.substring(CLASSPATH_PREFIX.length());
            classpath = true;
        } else if (pattern.startsWith("classpath*:")) {
            path = pattern.substring("classpath*:".length());
            classpath = true;
        } else if (pattern.startsWith(FILE_PREFIX)) {
            path = pattern.substring(FILE_PREFIX.length());
            classpath = false;
        } else {
            path = pattern;
            classpath = true;
        }
        path = path.replace('\\', '/');
        int slash = path.lastIndexOf('/');
        String dir = slash < 0 ? "" : path.substring(0, slash);
        String glob = path.substring(slash + 1);
        if (!glob.contains("*") && !glob.contains("?")) {
            Resource single =
                    classpath ? new ClassPathResource(path) : new FileSystemResource(path);
            return single.exists() ? new Resource[] {single} : new Resource[0];
        }
        PathMatcher matcher = FileSystems.getDefault().getPathMatcher("glob:" + glob);
        return classpath ? classpathMatches(dir, matcher) : fileMatches(dir, matcher);
    }

    private static Resource[] fileMatches(String dir, PathMatcher matcher) throws IOException {
        Path base = Path.of(dir.isEmpty() ? "." : dir);
        List<Resource> out = new ArrayList<>();
        if (!Files.isDirectory(base)) {
            return new Resource[0];
        }
        try (DirectoryStream<Path> stream = Files.newDirectoryStream(base)) {
            for (Path p : stream) {
                if (Files.isRegularFile(p) && matcher.matches(p.getFileName())) {
                    out.add(new FileSystemResource(p));
                }
            }
        }
        out.sort((a, b) -> a.getFilename().compareTo(b.getFilename()));
        return out.toArray(new Resource[0]);
    }

    private static Resource[] classpathMatches(String dir, PathMatcher matcher) throws IOException {
        ClassLoader loader = Thread.currentThread().getContextClassLoader();
        String prefix = dir.startsWith("/") ? dir.substring(1) : dir;
        Map<String, Resource> found = new LinkedHashMap<>();
        Enumeration<URL> roots = loader.getResources(prefix.isEmpty() ? "" : prefix + "/");
        if (!roots.hasMoreElements()) {
            roots = loader.getResources(prefix);
        }
        while (roots.hasMoreElements()) {
            URL root = roots.nextElement();
            URLConnection connection = root.openConnection();
            if (connection instanceof JarURLConnection jar) {
                connection.setUseCaches(false);
                try (JarFile file = jar.getJarFile()) {
                    String entryPrefix = prefix.isEmpty() ? "" : prefix + "/";
                    Enumeration<JarEntry> entries = file.entries();
                    while (entries.hasMoreElements()) {
                        JarEntry e = entries.nextElement();
                        String name = e.getName();
                        if (!e.isDirectory()
                                && name.startsWith(entryPrefix)
                                && name.indexOf('/', entryPrefix.length()) < 0
                                && matcher.matches(Path.of(name.substring(entryPrefix.length())))) {
                            found.putIfAbsent(name, new ClassPathResource(name));
                        }
                    }
                }
            } else if ("file".equals(root.getProtocol())) {
                try {
                    Path base = Path.of(root.toURI());
                    for (Resource r : fileMatches(base.toString(), matcher)) {
                        String name = (prefix.isEmpty() ? "" : prefix + "/") + r.getFilename();
                        found.putIfAbsent(name, new ClassPathResource(name));
                    }
                } catch (java.net.URISyntaxException e) {
                    throw new IOException(e);
                }
            }
        }
        List<Resource> out = new ArrayList<>(found.values());
        out.sort((a, b) -> a.getFilename().compareTo(b.getFilename()));
        return out.toArray(new Resource[0]);
    }
}
