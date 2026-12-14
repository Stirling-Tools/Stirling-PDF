package stirling.software.common.util;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.JarURLConnection;
import java.net.URL;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.jar.JarEntry;
import java.util.jar.JarFile;
import java.util.zip.GZIPOutputStream;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.configuration.InstallationPathConfig;

/**
 * Generates {@code .gz} siblings for bundled static assets on first boot.
 *
 * <p>The jar ships fonts, JS/WASM assets and locales raw (deflated inside the jar) with {@code .br}
 * build-time siblings for brotli clients but no {@code .gz} siblings: the sibling set cost ~35 MB
 * of image size. With {@code STIRLING_PRECOMPRESS_STATIC=true} the app writes each compressible
 * asset once into the writable static dir — the resource chain's first location — as both the raw
 * file and its {@code .gz} sibling. The raw copy matters: the encoding resolver looks for siblings
 * next to wherever the chain resolved the raw resource, so a classpath-resolved raw file never
 * finds a filesystem {@code .gz}. Brotli clients keep using the build-time {@code .br} siblings;
 * gzip-only clients (e.g. plain-HTTP LAN deployments, where browsers do not advertise brotli) fall
 * back to the generated {@code .gz}. Later boots skip files that already exist, and no compression
 * work happens per request.
 *
 * <p>Fonts are deliberately excluded: {@link BundledFontsExtractor} owns {@code static/fonts/}
 * (writing {@code .gz} siblings into the extracted-fonts directory the {@code /fonts/**} handler
 * serves filesystem-first), and the copies this class would write under the static dir were never
 * servable by the classpath-only fonts handler.
 */
@Slf4j
public final class BundledStaticPrecompressor {

    static final String ENABLE_ENV = "STIRLING_PRECOMPRESS_STATIC";
    static final String STATIC_ROOT = "static";

    /** Extensions worth a gzip sibling: text formats that deflate well and are served as-is. */
    static final Set<String> COMPRESSIBLE_EXTENSIONS =
            Set.of(
                    ".toml",
                    ".ttf",
                    ".otf",
                    ".js",
                    ".mjs",
                    ".css",
                    ".html",
                    ".json",
                    ".wasm",
                    ".svg",
                    ".xml",
                    ".txt",
                    ".webmanifest",
                    ".bcmap",
                    ".pfb");

    /** Known entries used to discover containing jars when directory entries are absent. */
    private static final List<String> PROBE_ENTRIES =
            List.of(
                    "static/locales/en-US/translation.toml",
                    "static/fonts/NotoSansSC-Regular.ttf",
                    "static/index.html");

    private BundledStaticPrecompressor() {}

    public static void maybePrecompressBundledStatic() {
        if (!"true".equalsIgnoreCase(System.getenv(ENABLE_ENV))) {
            return;
        }
        try {
            Path targetDir = Path.of(InstallationPathConfig.getStaticPath());
            int generated =
                    precompressBundledStatic(
                            targetDir, BundledStaticPrecompressor.class.getClassLoader());
            if (generated > 0) {
                log.info("Precompressed {} bundled static files under {}", generated, targetDir);
            }
        } catch (RuntimeException e) {
            log.warn("Could not precompress bundled static files: {}", e.getMessage());
        }
    }

    static int precompressBundledStatic(Path targetDir, ClassLoader classLoader) {
        int generated = 0;
        for (String entryName : staticEntryNames(classLoader)) {
            String relative = entryName.substring(STATIC_ROOT.length() + 1);
            // Fonts are owned by BundledFontsExtractor into the extracted-fonts dir;
            // copies written here under static/fonts/ would never be served.
            if (relative.startsWith("fonts/")) {
                continue;
            }
            Path rawTarget = targetDir.resolve(relative);
            Path gzTarget = targetDir.resolve(relative + ".gz");
            if (Files.exists(rawTarget) && Files.exists(gzTarget)) {
                continue;
            }
            try (InputStream in = classLoader.getResourceAsStream(entryName)) {
                if (in == null) {
                    log.warn(
                            "Bundled static file {} not readable from classpath, skipping",
                            entryName);
                    continue;
                }
                byte[] bytes = in.readAllBytes();
                Files.createDirectories(gzTarget.getParent());
                if (!Files.exists(rawTarget)) {
                    Files.write(rawTarget, bytes);
                }
                if (!Files.exists(gzTarget)) {
                    try (OutputStream out = new GZIPOutputStream(Files.newOutputStream(gzTarget))) {
                        out.write(bytes);
                    }
                    generated++;
                }
            } catch (IOException e) {
                log.warn(
                        "Could not precompress bundled static file {}: {}",
                        entryName,
                        e.getMessage());
                try {
                    Files.deleteIfExists(gzTarget);
                } catch (IOException ignored) {
                    // Best-effort cleanup of the partial file; the raw asset still serves.
                }
            }
        }
        return generated;
    }

    static boolean isCompressible(String entryName) {
        String lower = entryName.toLowerCase(Locale.ROOT);
        for (String extension : COMPRESSIBLE_EXTENSIONS) {
            if (lower.endsWith(extension)) {
                return true;
            }
        }
        return false;
    }

    private static List<String> staticEntryNames(ClassLoader classLoader) {
        Set<String> names = new LinkedHashSet<>();
        Set<String> scannedJars = new LinkedHashSet<>();
        try {
            for (String rootName : List.of(STATIC_ROOT, STATIC_ROOT + "/")) {
                Enumeration<URL> roots = classLoader.getResources(rootName);
                while (roots.hasMoreElements()) {
                    URL root = roots.nextElement();
                    if ("jar".equals(root.getProtocol())) {
                        collectFromJar(root, names, scannedJars);
                    } else if ("file".equals(root.getProtocol())) {
                        collectFromDirectory(Path.of(root.toURI()), names);
                    }
                }
            }
            // Jars without directory entries yield no root URL; probe known entries to find them.
            for (String probeEntry : PROBE_ENTRIES) {
                Enumeration<URL> probes = classLoader.getResources(probeEntry);
                while (probes.hasMoreElements()) {
                    URL probe = probes.nextElement();
                    if ("jar".equals(probe.getProtocol())) {
                        collectFromJar(probe, names, scannedJars);
                    } else if ("file".equals(probe.getProtocol())) {
                        collectFromDirectory(Path.of(probe.toURI()).getParent(), names);
                    }
                }
            }
        } catch (IOException | java.net.URISyntaxException e) {
            log.warn(
                    "Could not list bundled static files under {}: {}",
                    STATIC_ROOT,
                    e.getMessage());
        }
        return new ArrayList<>(names);
    }

    private static void collectFromJar(URL anyEntryUrl, Set<String> names, Set<String> scannedJars)
            throws IOException {
        JarURLConnection connection = (JarURLConnection) anyEntryUrl.openConnection();
        connection.setUseCaches(false);
        String jarKey = connection.getJarFileURL().toString();
        if (!scannedJars.add(jarKey)) {
            return;
        }
        try (JarFile jar = connection.getJarFile()) {
            String prefix = STATIC_ROOT + "/";
            Enumeration<JarEntry> entries = jar.entries();
            while (entries.hasMoreElements()) {
                String name = entries.nextElement().getName();
                if (name.startsWith(prefix) && !name.endsWith("/") && isCompressible(name)) {
                    names.add(name);
                }
            }
        }
    }

    private static void collectFromDirectory(Path dir, Set<String> names) throws IOException {
        Path staticDir = dir;
        if (!STATIC_ROOT.equals(dir.getFileName().toString())) {
            Path candidate = dir.resolve(STATIC_ROOT);
            if (Files.isDirectory(candidate)) {
                staticDir = candidate;
            } else if (dir.getParent() != null
                    && STATIC_ROOT.equals(dir.getParent().getFileName().toString())) {
                // Probe file's parent directory inside the static root.
                staticDir = dir.getParent();
            } else {
                return;
            }
        }
        if (!Files.isDirectory(staticDir)) {
            return;
        }
        final Path root = staticDir;
        try (var stream = Files.walk(root)) {
            stream.filter(Files::isRegularFile)
                    .forEach(
                            file -> {
                                String entryName =
                                        STATIC_ROOT
                                                + "/"
                                                + root.relativize(file)
                                                        .toString()
                                                        .replace('\\', '/');
                                if (isCompressible(entryName)) {
                                    names.add(entryName);
                                }
                            });
        }
    }
}
