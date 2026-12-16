package stirling.software.common.util;

import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.JarURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.HexFormat;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import java.util.jar.JarEntry;
import java.util.jar.JarFile;
import java.util.zip.GZIPOutputStream;

import lombok.extern.slf4j.Slf4j;

/**
 * Extracts the bundled {@code /static/fonts/*.ttf} set to a writable directory on first boot.
 *
 * <p>The full/fat Docker images ship the same TTFs inside the app jar (for the viewer's font
 * fallback) and used to copy them again into {@code /usr/share/fonts} for Ghostscript/fontconfig
 * (~31 MB duplicated per image). With {@code STIRLING_EXTRACT_SYSTEM_FONTS=true} the image drops
 * the copy layer; this extractor recreates the fonts under {@code <java.io.tmpdir>/fonts} — {@code
 * /tmp/stirling-pdf/fonts} in Docker, where the base image's fontconfig {@code conf.d} already
 * points — refreshes the fontconfig cache, and writes a {@code .gz} sibling per font so the
 * filesystem-first {@code /fonts/**} handler can serve gzip to HTTP clients (the jar ships no
 * {@code .br} siblings in Docker builds). Off by default so desktop runs, which load fonts from the
 * classpath, are unchanged.
 *
 * <p>The backend image enables extraction but strips the jar copy of the fonts (the loose system
 * copy in {@code /usr/share/fonts/truetype} is the single shipped copy, kept flat there for
 * PDFBox's system-dir font scan). When the classpath yields nothing, extraction falls back to that
 * flat system set, and {@link #openBundledFont} resolves the same way at runtime.
 */
@Slf4j
public final class BundledFontsExtractor {

    static final String ENABLE_ENV = "STIRLING_EXTRACT_SYSTEM_FONTS";
    static final String FONTS_ROOT = "static/fonts";
    static final Path SYSTEM_FONT_DIR = Path.of("/usr/share/fonts/truetype");

    private BundledFontsExtractor() {}

    public static void maybeExtractBundledFonts() {
        if (!isExtractionEnabled()) {
            return;
        }
        Path targetDir = extractedFontsDir();
        int extracted =
                extractBundledFonts(targetDir, BundledFontsExtractor.class.getClassLoader());
        if (extracted > 0) {
            log.info("Extracted {} bundled system fonts to {}", extracted, targetDir);
            // Ghostscript's Fontmap and PDFBox's system scan resolve Liberation through
            // this directory / the system dir; a partial extraction must be loud here
            // rather than a silent blank page at request time (ultra-lite tolerates
            // absence, so this warns instead of failing boot).
            for (String liberation : LIBERATION_FONT_NAMES) {
                if (!Files.isRegularFile(targetDir.resolve(liberation))
                        && !Files.isRegularFile(SYSTEM_FONT_DIR.resolve(liberation))) {
                    log.error(
                            "Liberation font {} missing after extraction; unembedded-font rendering will degrade",
                            liberation);
                }
            }
            runFcCache();
        }
    }

    public static boolean isExtractionEnabled() {
        String property = System.getProperty("stirling.extract-system-fonts");
        if (property != null) {
            return "true".equalsIgnoreCase(property);
        }
        return "true".equalsIgnoreCase(System.getenv(ENABLE_ENV));
    }

    public static Path extractedFontsDir() {
        Path tmpDir = Path.of(System.getProperty("java.io.tmpdir"));
        return tmpDir.endsWith("stirling-pdf")
                ? tmpDir.resolve("fonts")
                : tmpDir.resolve("stirling-pdf/fonts");
    }

    /**
     * Opens a bundled font by classpath path ({@code static/fonts/<file>.ttf}), falling back to the
     * extracted directory and then the flat system font dir when the jar copy was stripped (backend
     * image). Throws {@link FileNotFoundException} when no copy exists anywhere.
     */
    public static InputStream openBundledFont(String classpathPath) throws IOException {
        return openBundledFont(
                classpathPath,
                BundledFontsExtractor.class.getClassLoader(),
                extractedFontsDir(),
                SYSTEM_FONT_DIR);
    }

    static InputStream openBundledFont(
            String classpathPath, ClassLoader classLoader, Path extractedDir, Path systemDir)
            throws IOException {
        InputStream in = classLoader.getResourceAsStream(classpathPath);
        if (in != null) {
            return in;
        }
        String fileName = Path.of(classpathPath).getFileName().toString();
        if (extractedDir != null) {
            Path extracted = extractedDir.resolve(fileName);
            if (Files.isRegularFile(extracted)) {
                return Files.newInputStream(extracted);
            }
        }
        if (systemDir != null) {
            Path system = systemDir.resolve(fileName);
            if (Files.isRegularFile(system)) {
                return Files.newInputStream(system);
            }
        }
        throw new FileNotFoundException("Bundled font not found: " + classpathPath);
    }

    static int extractBundledFonts(Path targetDir, ClassLoader classLoader) {
        return extractBundledFonts(targetDir, classLoader, SYSTEM_FONT_DIR);
    }

    static int extractBundledFonts(Path targetDir, ClassLoader classLoader, Path systemFontDir) {
        List<String> fontNames = fontEntryNames(classLoader);
        String stamp = bundledFontsStamp(classLoader, fontNames);
        if (stamp != null && isAlreadyExtracted(targetDir, fontNames, stamp)) {
            log.info("Bundled fonts already extracted in {}; skipping copy", targetDir);
            return fontNames.size();
        }
        int extracted = 0;
        for (String entryName : fontNames) {
            String fileName = Path.of(entryName).getFileName().toString();
            try (InputStream in = classLoader.getResourceAsStream(entryName)) {
                if (in == null) {
                    log.warn("Bundled font {} not readable from classpath, skipping", entryName);
                    continue;
                }
                Files.createDirectories(targetDir);
                Path extractedFile = targetDir.resolve(fileName);
                Files.copy(in, extractedFile, StandardCopyOption.REPLACE_EXISTING);
                writeGzipSibling(extractedFile);
                extracted++;
            } catch (IOException e) {
                log.warn("Could not extract bundled font {}: {}", entryName, e.getMessage());
            }
        }
        if (stamp != null && extracted == fontNames.size() && extracted > 0) {
            try {
                Files.writeString(
                        targetDir.resolve(".bundled-fonts-stamp"), stamp, StandardCharsets.UTF_8);
            } catch (IOException e) {
                log.warn("Could not write bundled fonts stamp: {}", e.getMessage());
            }
        }
        if (extracted == 0 && systemFontDir != null && Files.isDirectory(systemFontDir)) {
            // Backend image: the jar copy was stripped; the flat system set is the
            // only shipped copy. Flat only -- the subdirs (dejavu/, liberation/, ...)
            // are distro duplicates that must not be extracted a second time.
            log.info(
                    "No bundled fonts on the classpath; falling back to system fonts in {}",
                    systemFontDir);
            try (var stream = Files.list(systemFontDir)) {
                for (Path file :
                        stream.filter(
                                        f ->
                                                Files.isRegularFile(f)
                                                        && f.getFileName()
                                                                .toString()
                                                                .endsWith(".ttf"))
                                .sorted()
                                .toList()) {
                    try {
                        Files.createDirectories(targetDir);
                        Path extractedFile = targetDir.resolve(file.getFileName().toString());
                        Files.copy(file, extractedFile, StandardCopyOption.REPLACE_EXISTING);
                        writeGzipSibling(extractedFile);
                        extracted++;
                    } catch (IOException e) {
                        log.warn(
                                "Could not extract system font {}: {}",
                                file.getFileName(),
                                e.getMessage());
                    }
                }
            } catch (IOException e) {
                log.warn("Could not list system fonts in {}: {}", systemFontDir, e.getMessage());
            }
        }
        return extracted;
    }

    private static boolean isAlreadyExtracted(
            Path targetDir, List<String> fontNames, String stamp) {
        try {
            Path stampFile = targetDir.resolve(".bundled-fonts-stamp");
            if (!Files.isRegularFile(stampFile)
                    || !stamp.equals(Files.readString(stampFile).trim())) {
                return false;
            }
            for (String entryName : fontNames) {
                String fileName = Path.of(entryName).getFileName().toString();
                Path extracted = targetDir.resolve(fileName);
                if (!Files.isRegularFile(extracted)
                        || !Files.isRegularFile(targetDir.resolve(fileName + ".gz"))) {
                    return false;
                }
            }
            return true;
        } catch (IOException e) {
            return false;
        }
    }

    private static String bundledFontsStamp(ClassLoader classLoader, List<String> fontNames) {
        if (fontNames.isEmpty()) {
            return null;
        }
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            List<String> sorted = fontNames.stream().sorted().toList();
            for (String entryName : sorted) {
                String line = entryName + ":" + entrySize(classLoader, entryName) + "\n";
                digest.update(line.getBytes(StandardCharsets.UTF_8));
            }
            return HexFormat.of().formatHex(digest.digest());
        } catch (NoSuchAlgorithmException e) {
            return null;
        }
    }

    private static long entrySize(ClassLoader classLoader, String entryName) {
        try {
            URL url = classLoader.getResource(entryName);
            if (url == null) {
                return -1;
            }
            if ("jar".equals(url.getProtocol())) {
                JarEntry entry = ((JarURLConnection) url.openConnection()).getJarEntry();
                return entry != null ? entry.getSize() : -1;
            }
            return Files.size(Path.of(url.toURI()));
        } catch (IOException | java.net.URISyntaxException e) {
            return -1;
        }
    }

    // The /fonts/** handler is filesystem-first on this directory when extraction is enabled,
    // so the .gz sibling must sit next to the raw file for the encoding resolver to find it.
    // A failed sibling never fails extraction: the raw font still serves.
    private static void writeGzipSibling(Path rawFile) {
        Path gzFile = rawFile.resolveSibling(rawFile.getFileName() + ".gz");
        try (InputStream in = Files.newInputStream(rawFile);
                OutputStream out =
                        new GZIPOutputStream(
                                Files.newOutputStream(
                                        gzFile,
                                        StandardOpenOption.CREATE,
                                        StandardOpenOption.TRUNCATE_EXISTING))) {
            in.transferTo(out);
        } catch (IOException e) {
            log.warn(
                    "Could not write gzip sibling for {}: {}",
                    rawFile.getFileName(),
                    e.getMessage());
            try {
                Files.deleteIfExists(gzFile);
            } catch (IOException ignored) {
                // Best-effort cleanup of the partial file; the raw font still serves.
            }
        }
    }

    // Probe filenames shipped together in static/fonts. Any one of them locates the
    // containing jar even when the jar has no "static/fonts/" directory entry, in
    // which case getResources(FONTS_ROOT) finds nothing.
    private static final List<String> LIBERATION_FONT_NAMES =
            List.of(
                    "LiberationSans-Regular.ttf",
                    "LiberationSans-Bold.ttf",
                    "LiberationSans-Italic.ttf",
                    "LiberationSans-BoldItalic.ttf",
                    "LiberationSerif-Regular.ttf",
                    "LiberationSerif-Bold.ttf",
                    "LiberationSerif-Italic.ttf",
                    "LiberationSerif-BoldItalic.ttf",
                    "LiberationMono-Regular.ttf",
                    "LiberationMono-Bold.ttf",
                    "LiberationMono-Italic.ttf",
                    "LiberationMono-BoldItalic.ttf");

    private static final List<String> PROBE_FONT_NAMES =
            List.of(
                    "NotoSansSC-Regular.ttf",
                    "DejaVuSans.ttf",
                    "LiberationSerif-Regular.ttf",
                    "NotoSans-Regular.ttf");

    private static List<String> fontEntryNames(ClassLoader classLoader) {
        Set<String> names = new LinkedHashSet<>();
        Set<String> scannedJars = new LinkedHashSet<>();
        try {
            collectRootUrls(classLoader, names, scannedJars);
            collectProbeUrls(classLoader, names, scannedJars);
        } catch (IOException | java.net.URISyntaxException e) {
            log.warn("Could not list bundled fonts under {}: {}", FONTS_ROOT, e.getMessage());
        }
        return new ArrayList<>(names);
    }

    private static void collectRootUrls(
            ClassLoader classLoader, Set<String> names, Set<String> scannedJars)
            throws IOException, java.net.URISyntaxException {
        for (String rootName : List.of(FONTS_ROOT, FONTS_ROOT + "/")) {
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
    }

    private static void collectProbeUrls(
            ClassLoader classLoader, Set<String> names, Set<String> scannedJars)
            throws IOException, java.net.URISyntaxException {
        for (String probe : PROBE_FONT_NAMES) {
            Enumeration<URL> urls = classLoader.getResources(FONTS_ROOT + "/" + probe);
            while (urls.hasMoreElements()) {
                URL url = urls.nextElement();
                if ("jar".equals(url.getProtocol())) {
                    collectFromJar(url, names, scannedJars);
                } else if ("file".equals(url.getProtocol())) {
                    collectFromDirectory(Path.of(url.toURI()).getParent(), names);
                }
            }
        }
    }

    private static void collectFromJar(URL root, Set<String> names, Set<String> scannedJars)
            throws IOException {
        JarURLConnection connection = (JarURLConnection) root.openConnection();
        connection.setUseCaches(false);
        String jarPath = connection.getJarFileURL().toString();
        if (!scannedJars.add(jarPath)) {
            return;
        }
        try (JarFile jar = connection.getJarFile()) {
            String prefix = FONTS_ROOT + "/";
            Enumeration<JarEntry> entries = jar.entries();
            while (entries.hasMoreElements()) {
                String name = entries.nextElement().getName();
                if (name.startsWith(prefix) && name.endsWith(".ttf")) {
                    names.add(name);
                }
            }
        }
    }

    private static void collectFromDirectory(Path dir, Set<String> names) throws IOException {
        if (!Files.isDirectory(dir)) {
            return;
        }
        try (var stream = Files.list(dir)) {
            stream.filter(file -> file.getFileName().toString().endsWith(".ttf"))
                    .forEach(file -> names.add(FONTS_ROOT + "/" + file.getFileName()));
        }
    }

    private static void runFcCache() {
        Path fcCache = Path.of("/usr/bin/fc-cache");
        if (!Files.isExecutable(fcCache)) {
            return;
        }
        try {
            Process process = new ProcessBuilder(fcCache.toString(), "-f").start();
            if (!process.waitFor(30, TimeUnit.SECONDS)) {
                process.destroyForcibly();
                log.warn("fc-cache did not finish within 30s; fontconfig will rescan on demand");
            }
        } catch (IOException e) {
            log.warn("Could not run fc-cache: {}", e.getMessage());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
