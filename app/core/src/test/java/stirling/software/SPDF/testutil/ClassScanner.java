package stirling.software.SPDF.testutil;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.net.JarURLConnection;
import java.net.URISyntaxException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.jar.JarEntry;
import java.util.jar.JarFile;
import java.util.stream.Stream;

/**
 * Classpath scan without Spring: finds classes under a package whose class file mentions a given
 * type (e.g. an annotation), then loads only those.
 */
public final class ClassScanner {

    private ClassScanner() {}

    public static List<Class<?>> classesReferencing(String basePackage, Class<?> referenced) {
        return scan(
                basePackage,
                referenced.getName().replace('.', '/').getBytes(StandardCharsets.UTF_8));
    }

    /** Every class under the package (an empty needle matches all class files). */
    public static List<Class<?>> classesIn(String basePackage) {
        return scan(basePackage, new byte[0]);
    }

    private static List<Class<?>> scan(String basePackage, byte[] needle) {
        ClassLoader loader = ClassScanner.class.getClassLoader();
        String root = basePackage.replace('.', '/');
        Set<String> classNames = new LinkedHashSet<>();
        try {
            Enumeration<URL> roots = loader.getResources(root);
            while (roots.hasMoreElements()) {
                URL url = roots.nextElement();
                if ("file".equals(url.getProtocol())) {
                    scanDirectory(Paths.get(url.toURI()), root, needle, classNames);
                } else if ("jar".equals(url.getProtocol())) {
                    scanJar(url, root, needle, classNames);
                }
            }
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        } catch (URISyntaxException e) {
            throw new IllegalStateException(e);
        }

        List<Class<?>> matches = new ArrayList<>();
        for (String className : classNames) {
            try {
                matches.add(Class.forName(className, false, loader));
            } catch (ClassNotFoundException | LinkageError e) {
                // Optional-dependency classes may not load in this flavor
            }
        }
        return matches;
    }

    private static void scanDirectory(Path base, String root, byte[] needle, Set<String> out)
            throws IOException {
        Path classpathRoot = base;
        for (int i = 0; i < root.split("/").length; i++) {
            classpathRoot = classpathRoot.getParent();
        }
        try (Stream<Path> files = Files.walk(base)) {
            for (Path file : (Iterable<Path>) files::iterator) {
                if (file.toString().endsWith(".class")
                        && contains(Files.readAllBytes(file), needle)) {
                    out.add(toClassName(classpathRoot.relativize(file).toString()));
                }
            }
        }
    }

    private static void scanJar(URL url, String root, byte[] needle, Set<String> out)
            throws IOException {
        JarURLConnection connection = (JarURLConnection) url.openConnection();
        connection.setUseCaches(false);
        try (JarFile jar = connection.getJarFile()) {
            Enumeration<JarEntry> entries = jar.entries();
            while (entries.hasMoreElements()) {
                JarEntry entry = entries.nextElement();
                String name = entry.getName();
                if (!name.startsWith(root) || !name.endsWith(".class")) {
                    continue;
                }
                try (InputStream in = jar.getInputStream(entry)) {
                    if (contains(in.readAllBytes(), needle)) {
                        out.add(toClassName(name));
                    }
                }
            }
        }
    }

    private static String toClassName(String path) {
        String slashed = path.replace('\\', '/');
        return slashed.substring(0, slashed.length() - ".class".length()).replace('/', '.');
    }

    private static boolean contains(byte[] bytes, byte[] needle) {
        outer:
        for (int i = 0; i <= bytes.length - needle.length; i++) {
            for (int j = 0; j < needle.length; j++) {
                if (bytes[i + j] != needle[j]) {
                    continue outer;
                }
            }
            return true;
        }
        return false;
    }
}
