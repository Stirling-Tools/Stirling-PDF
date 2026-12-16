package stirling.software.common.util;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.ByteArrayOutputStream;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.net.URLClassLoader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.jar.JarEntry;
import java.util.jar.JarOutputStream;
import java.util.zip.GZIPInputStream;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class BundledFontsExtractorTest {

    @Test
    void extractsTtfFilesFromJarClasspath(@TempDir Path tempDir) throws IOException {
        Path jarPath = tempDir.resolve("fonts.jar");
        try (JarOutputStream jar = new JarOutputStream(Files.newOutputStream(jarPath))) {
            jar.putNextEntry(new JarEntry("static/fonts/NotoSansSC-Regular.ttf"));
            jar.write("fake-ttf-bytes".getBytes());
            jar.closeEntry();
            jar.putNextEntry(new JarEntry("static/fonts/NotoSansSC-LICENSE.txt"));
            jar.write("license".getBytes());
            jar.closeEntry();
        }

        Path target = tempDir.resolve("extracted");
        URLClassLoader loader = new URLClassLoader(new URL[] {jarPath.toUri().toURL()}, null);
        try (loader) {
            int extracted = BundledFontsExtractor.extractBundledFonts(target, loader);
            assertThat(extracted).isEqualTo(1);
        }
        assertThat(Files.readString(target.resolve("NotoSansSC-Regular.ttf")))
                .isEqualTo("fake-ttf-bytes");
        assertThat(target.resolve("NotoSansSC-LICENSE.txt")).doesNotExist();
        // The /fonts/** handler serves .gz siblings from the extracted dir.
        assertThat(gunzip(target.resolve("NotoSansSC-Regular.ttf.gz"))).isEqualTo("fake-ttf-bytes");
        assertThat(target.resolve("NotoSansSC-LICENSE.txt.gz")).doesNotExist();
    }

    private static String gunzip(Path gz) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (GZIPInputStream in = new GZIPInputStream(Files.newInputStream(gz))) {
            in.transferTo(out);
        }
        return out.toString(StandardCharsets.UTF_8);
    }

    @Test
    void secondExtractionSkipsCopyWhenStampMatches(@TempDir Path tempDir) throws IOException {
        Path jarPath = tempDir.resolve("fonts.jar");
        try (JarOutputStream jar = new JarOutputStream(Files.newOutputStream(jarPath))) {
            jar.putNextEntry(new JarEntry("static/fonts/NotoSansSC-Regular.ttf"));
            jar.write("fake-ttf-bytes".getBytes());
            jar.closeEntry();
        }
        Path target = tempDir.resolve("extracted");
        URLClassLoader loader = new URLClassLoader(new URL[] {jarPath.toUri().toURL()}, null);
        try (loader) {
            assertThat(BundledFontsExtractor.extractBundledFonts(target, loader)).isEqualTo(1);

            Path extractedFile = target.resolve("NotoSansSC-Regular.ttf");
            var past = java.time.Instant.parse("2001-01-01T00:00:00Z");
            Files.setLastModifiedTime(extractedFile, java.nio.file.attribute.FileTime.from(past));

            assertThat(BundledFontsExtractor.extractBundledFonts(target, loader)).isEqualTo(1);
            assertThat(Files.getLastModifiedTime(extractedFile).toInstant()).isEqualTo(past);

            // A missing .gz sibling invalidates the stamp fast path.
            Files.delete(target.resolve("NotoSansSC-Regular.ttf.gz"));
            assertThat(BundledFontsExtractor.extractBundledFonts(target, loader)).isEqualTo(1);
            assertThat(target.resolve("NotoSansSC-Regular.ttf.gz")).exists();
        }
    }

    @Test
    void extractsNothingWhenFontsRootIsAbsent(@TempDir Path tempDir) {
        Path target = tempDir.resolve("extracted");
        int extracted =
                BundledFontsExtractor.extractBundledFonts(
                        target,
                        new URLClassLoader(new URL[0], null),
                        tempDir.resolve("no-system-fonts"));
        assertThat(extracted).isZero();
        assertThat(target).doesNotExist();
    }

    @Test
    void fallsBackToFlatSystemFontsWhenClasspathEmpty(@TempDir Path tempDir) throws IOException {
        Path systemDir = tempDir.resolve("system-fonts");
        Files.createDirectories(systemDir.resolve("dejavu"));
        Files.writeString(systemDir.resolve("DejaVuSans.ttf"), "system-ttf");
        Files.writeString(systemDir.resolve("LiberationSans-Regular.ttf"), "liberation");
        Files.writeString(systemDir.resolve("dejavu/DejaVuSans-Bold.ttf"), "subdir-bytes");
        Files.writeString(systemDir.resolve("LICENSE.txt"), "license");

        Path target = tempDir.resolve("extracted");
        int extracted =
                BundledFontsExtractor.extractBundledFonts(
                        target, new URLClassLoader(new URL[0], null), systemDir);

        assertThat(extracted).isEqualTo(2);
        assertThat(Files.readString(target.resolve("DejaVuSans.ttf"))).isEqualTo("system-ttf");
        assertThat(target.resolve("DejaVuSans-Bold.ttf")).doesNotExist();
        assertThat(gunzip(target.resolve("DejaVuSans.ttf.gz"))).isEqualTo("system-ttf");
    }

    @Test
    void classpathHitSuppressesSystemFallback(@TempDir Path tempDir) throws IOException {
        Path jarPath = tempDir.resolve("fonts.jar");
        try (JarOutputStream jar = new JarOutputStream(Files.newOutputStream(jarPath))) {
            jar.putNextEntry(new JarEntry("static/fonts/NotoSans-Regular.ttf"));
            jar.write("classpath-ttf".getBytes());
            jar.closeEntry();
        }
        Path systemDir = tempDir.resolve("system-fonts");
        Files.createDirectories(systemDir);
        Files.writeString(systemDir.resolve("DejaVuSans.ttf"), "system-ttf");

        Path target = tempDir.resolve("extracted");
        URLClassLoader loader = new URLClassLoader(new URL[] {jarPath.toUri().toURL()}, null);
        try (loader) {
            int extracted = BundledFontsExtractor.extractBundledFonts(target, loader, systemDir);
            assertThat(extracted).isEqualTo(1);
        }
        assertThat(target.resolve("DejaVuSans.ttf")).doesNotExist();
    }

    @Test
    void openBundledFontPrefersClasspathThenExtractedThenSystem(@TempDir Path tempDir)
            throws IOException {
        Path jarPath = tempDir.resolve("fonts.jar");
        try (JarOutputStream jar = new JarOutputStream(Files.newOutputStream(jarPath))) {
            jar.putNextEntry(new JarEntry("static/fonts/NotoSans-Regular.ttf"));
            jar.write("classpath".getBytes(StandardCharsets.UTF_8));
            jar.closeEntry();
        }
        Path extracted = tempDir.resolve("extracted");
        Path system = tempDir.resolve("system");
        Files.createDirectories(extracted);
        Files.createDirectories(system);
        Files.writeString(extracted.resolve("NotoSans-Regular.ttf"), "extracted");
        Files.writeString(system.resolve("NotoSans-Regular.ttf"), "system");
        Files.writeString(extracted.resolve("DejaVuSans.ttf"), "extracted-dejavu");
        Files.writeString(system.resolve("DejaVuSans.ttf"), "system-dejavu");
        Files.writeString(system.resolve("LiberationSans-Regular.ttf"), "system-liberation");

        URLClassLoader loader = new URLClassLoader(new URL[] {jarPath.toUri().toURL()}, null);
        try (loader) {
            assertThat(readString("static/fonts/NotoSans-Regular.ttf", loader, extracted, system))
                    .isEqualTo("classpath");
            assertThat(readString("static/fonts/DejaVuSans.ttf", loader, extracted, system))
                    .isEqualTo("extracted-dejavu");
            assertThat(
                            readString(
                                    "static/fonts/LiberationSans-Regular.ttf",
                                    loader,
                                    extracted,
                                    system))
                    .isEqualTo("system-liberation");
            assertThatThrownBy(
                            () ->
                                    BundledFontsExtractor.openBundledFont(
                                            "static/fonts/Missing.ttf", loader, extracted, system))
                    .isInstanceOf(FileNotFoundException.class)
                    .hasMessageContaining("static/fonts/Missing.ttf");
        }
    }

    private static String readString(String path, ClassLoader loader, Path extracted, Path system)
            throws IOException {
        try (InputStream in =
                BundledFontsExtractor.openBundledFont(path, loader, extracted, system)) {
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }
}
