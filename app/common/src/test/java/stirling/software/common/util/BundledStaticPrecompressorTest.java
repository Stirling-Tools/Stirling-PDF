package stirling.software.common.util;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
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

class BundledStaticPrecompressorTest {

    @TempDir Path tempDir;

    @Test
    void precompressesCompressibleEntriesFromJarClasspath() throws IOException {
        Path jar = tempDir.resolve("static.jar");
        String toml = "key = \"Hello\"";
        String js = "console.log('hi');";
        try (OutputStream out = Files.newOutputStream(jar);
                JarOutputStream jos = new JarOutputStream(out)) {
            // No directory entries: enumeration must still find the entries.
            put(jos, "static/locales/en-US/translation.toml", toml);
            put(jos, "static/locales/de-DE/translation.toml", toml);
            put(jos, "static/fonts/NotoSansSC-Regular.ttf", "fake-font-bytes");
            put(jos, "static/assets/app-abc123.js", js);
            put(jos, "static/assets/big.wasm", "fake-wasm-bytes");
            put(jos, "static/index.html", "<html></html>");
            put(jos, "static/images/logo.png", "not-compressed");
            put(jos, "static/assets/already.js.gz", "already-compressed");
            put(jos, "static/pdfjs/cmaps/UniGB-UCS2-H.bcmap", "cmap-bytes");
            put(jos, "static/pdfjs/standard_fonts/FoxitSerif.pfb", "pfb-bytes");
        }

        Path target = tempDir.resolve("static-out");
        URLClassLoader loader = new URLClassLoader(new URL[] {jar.toUri().toURL()}, null);
        int generated;
        try (loader) {
            generated = BundledStaticPrecompressor.precompressBundledStatic(target, loader);
            // 8 compressible entries minus the font (owned by BundledFontsExtractor).
            assertThat(generated).isEqualTo(7);

            assertThat(Files.readString(target.resolve("locales/en-US/translation.toml")))
                    .isEqualTo(toml);
            assertThat(gunzip(target.resolve("locales/en-US/translation.toml.gz"))).isEqualTo(toml);
            assertThat(Files.exists(target.resolve("fonts/NotoSansSC-Regular.ttf"))).isFalse();
            assertThat(Files.exists(target.resolve("fonts/NotoSansSC-Regular.ttf.gz"))).isFalse();
            assertThat(gunzip(target.resolve("pdfjs/cmaps/UniGB-UCS2-H.bcmap.gz")))
                    .isEqualTo("cmap-bytes");
            assertThat(gunzip(target.resolve("pdfjs/standard_fonts/FoxitSerif.pfb.gz")))
                    .isEqualTo("pfb-bytes");
            assertThat(gunzip(target.resolve("assets/app-abc123.js.gz"))).isEqualTo(js);
            assertThat(Files.exists(target.resolve("assets/big.wasm.gz"))).isTrue();
            assertThat(Files.exists(target.resolve("index.html.gz"))).isTrue();
            assertThat(Files.exists(target.resolve("images/logo.png"))).isFalse();
            assertThat(Files.exists(target.resolve("assets/already.js.gz"))).isFalse();

            // Idempotent: existing raw+gz pairs are skipped.
            assertThat(BundledStaticPrecompressor.precompressBundledStatic(target, loader))
                    .isZero();
        }
    }

    @Test
    void returnsZeroWhenClasspathHasNoStaticRoot() throws IOException {
        Path emptyDir = tempDir.resolve("empty");
        Files.createDirectories(emptyDir);
        Path target = tempDir.resolve("static-out");
        URLClassLoader loader = new URLClassLoader(new URL[] {emptyDir.toUri().toURL()}, null);
        try (loader) {
            assertThat(BundledStaticPrecompressor.precompressBundledStatic(target, loader))
                    .isZero();
        }
        assertThat(Files.exists(target)).isFalse();
    }

    private static void put(JarOutputStream jos, String name, String content) throws IOException {
        jos.putNextEntry(new JarEntry(name));
        jos.write(content.getBytes(StandardCharsets.UTF_8));
        jos.closeEntry();
    }

    private static String gunzip(Path gz) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (GZIPInputStream in = new GZIPInputStream(Files.newInputStream(gz))) {
            in.transferTo(out);
        }
        return out.toString(StandardCharsets.UTF_8);
    }
}
