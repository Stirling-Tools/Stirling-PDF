package stirling.software.common.util;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

import lombok.extern.slf4j.Slf4j;

import stirling.software.jpdfium.PdfImageConverter;
import stirling.software.jpdfium.model.ImageFormat;
import stirling.software.jpdfium.panama.NativeLoader;

@Slf4j
public final class JpdfiumNativePreloader {

    static final String MANIFEST = "jpdfium-natives.txt";

    private JpdfiumNativePreloader() {}

    public static void preloadBundledNatives() {
        String javaHome = System.getProperty("java.home");
        List<Path> libraries = javaHome == null ? List.of() : bundledLibraries(Path.of(javaHome));
        if (libraries.isEmpty()) {
            try {
                NativeLoader.ensureLoaded();
                log.info("Preloaded JPDFium native bridge");
            } catch (Throwable e) {
                log.debug("JPDFium native preload skipped: {}", e.toString());
            }
            return;
        }
        for (Path library : libraries) {
            try {
                System.load(library.toString());
            } catch (UnsatisfiedLinkError e) {
                log.warn("Could not preload JPDFium native {}: {}", library, e.getMessage());
            }
        }
        log.info(
                "Preloaded {} JPDFium natives from {}",
                libraries.size(),
                libraries.get(0).getParent());
    }

    /** Resolves JPDFium's ServiceLoader image codecs before request threads cache a miss. */
    public static void initialiseImageCodecs() {
        ClassLoader previous = Thread.currentThread().getContextClassLoader();
        Thread.currentThread().setContextClassLoader(JpdfiumNativePreloader.class.getClassLoader());
        try {
            boolean webpAvailable = PdfImageConverter.canWrite(ImageFormat.WEBP);
            log.info("JPDFium libvips WebP encode available at startup: {}", webpAvailable);
        } catch (Throwable e) {
            log.debug("JPDFium image codec initialisation skipped: {}", e.getMessage());
        } finally {
            Thread.currentThread().setContextClassLoader(previous);
        }
    }

    static List<Path> bundledLibraries(Path javaHome) {
        Path binDir = javaHome.resolve("bin");
        Path manifest = binDir.resolve(MANIFEST);
        if (!Files.isRegularFile(manifest)) {
            return List.of();
        }
        try {
            return Files.readAllLines(manifest, StandardCharsets.UTF_8).stream()
                    .map(String::trim)
                    .filter(name -> !name.isEmpty() && !name.startsWith("#"))
                    .map(binDir::resolve)
                    .filter(Files::isRegularFile)
                    .toList();
        } catch (IOException e) {
            log.warn("Could not read {}: {}", manifest, e.getMessage());
            return List.of();
        }
    }
}
