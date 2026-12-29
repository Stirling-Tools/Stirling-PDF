package stirling.software.common.util;

import java.io.BufferedOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Locale;
import java.util.Set;
import java.util.zip.Deflater;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

import org.apache.pdfbox.pdmodel.PDDocument;

/**
 * Streams ZIP archives straight to an HTTP or file {@link OutputStream} with a large buffer and
 * adaptive compression: already-compressed formats and freshly Flate-compressed PDFs skip redundant
 * deflate CPU, while compressible file entries deflate at {@link Deflater#BEST_SPEED}.
 */
public final class StreamingZipWriter implements AutoCloseable {

    private static final int BUFFER_BYTES = 256 * 1024;
    private static final int PROBE_BYTES = 64 * 1024;

    private static final Set<String> PRECOMPRESSED_EXTENSIONS =
            Set.of(
                    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".zip", ".gz", ".bz2", ".xz", ".7z",
                    ".mp4", ".mp3", ".cbz", ".cbr", ".woff", ".woff2");

    private final ZipOutputStream zipOut;
    private final OutputStream bufferedEntryOut;
    private final byte[] copyBuffer = new byte[BUFFER_BYTES];
    private final byte[] probeOutBuffer = new byte[PROBE_BYTES];
    private Deflater probeDeflater;

    @FunctionalInterface
    public interface EntryWriter {
        void writeTo(OutputStream out) throws IOException;
    }

    public StreamingZipWriter(OutputStream target) {
        this.zipOut = new ZipOutputStream(new BufferedOutputStream(target, BUFFER_BYTES));
        // Coalesce small writes from PDFBox COSWriter / ImageIO before hitting ZipOutputStream's
        // synchronized CRC32 + Deflater path, without closing zipOut when an entry finishes.
        this.bufferedEntryOut =
                new BufferedOutputStream(
                        new OutputStream() {
                            @Override
                            public void write(int b) throws IOException {
                                zipOut.write(b);
                            }

                            @Override
                            public void write(byte[] b, int off, int len) throws IOException {
                                zipOut.write(b, off, len);
                            }

                            @Override
                            public void flush() throws IOException {
                                zipOut.flush();
                            }
                        },
                        BUFFER_BYTES);
    }

    /**
     * Streams a {@link PDDocument} entry while compressing any large uncompressed PDF streams in
     * parallel on the fly, avoiding redundant outer ZIP deflation.
     */
    public void writeCompressedPdf(String entryName, PDDocument doc) throws IOException {
        zipOut.setLevel(Deflater.NO_COMPRESSION);
        zipOut.putNextEntry(new ZipEntry(entryName));
        PdfIOUtils.saveCompressingUncompressedStreams(doc, bufferedEntryOut);
        bufferedEntryOut.flush();
        zipOut.closeEntry();
    }

    /**
     * Writes an entry using {@link Deflater#NO_COMPRESSION} for already-compressed formats (PNG,
     * JPEG, WebP, etc.) and {@link Deflater#BEST_SPEED} otherwise.
     */
    public void writeEntry(String entryName, EntryWriter writer) throws IOException {
        zipOut.setLevel(isPrecompressed(entryName) ? Deflater.NO_COMPRESSION : Deflater.BEST_SPEED);
        zipOut.putNextEntry(new ZipEntry(entryName));
        writer.writeTo(bufferedEntryOut);
        bufferedEntryOut.flush();
        zipOut.closeEntry();
    }

    /**
     * Writes an entry without outer ZIP deflation — intended for already-compressed payloads such
     * as PNG, JPEG, or WebP images.
     */
    public void writeUncompressedEntry(String entryName, EntryWriter writer) throws IOException {
        zipOut.setLevel(Deflater.NO_COMPRESSION);
        zipOut.putNextEntry(new ZipEntry(entryName));
        writer.writeTo(bufferedEntryOut);
        bufferedEntryOut.flush();
        zipOut.closeEntry();
    }

    /**
     * Writes a compressible byte payload (such as JSON or HTML) deflated at {@link
     * Deflater#BEST_SPEED}.
     */
    public void writeDeflatedBytes(String entryName, byte[] data) throws IOException {
        zipOut.setLevel(Deflater.BEST_SPEED);
        zipOut.putNextEntry(new ZipEntry(entryName));
        zipOut.write(data);
        zipOut.closeEntry();
    }

    /** Copies an already-compressed or adaptive stream entry into the ZIP without a temp file. */
    public void writeStream(String entryName, InputStream in) throws IOException {
        if (isPrecompressed(entryName)) {
            zipOut.setLevel(Deflater.NO_COMPRESSION);
            zipOut.putNextEntry(new ZipEntry(entryName));
            int read;
            while ((read = in.read(copyBuffer)) >= 0) {
                if (read > 0) {
                    zipOut.write(copyBuffer, 0, read);
                }
            }
            zipOut.closeEntry();
            return;
        }
        int probeLen = readFully(in, copyBuffer, PROBE_BYTES);
        boolean compressible = probeLen >= 1024 && isCompressible(copyBuffer, probeLen);
        zipOut.setLevel(compressible ? Deflater.BEST_SPEED : Deflater.NO_COMPRESSION);
        zipOut.putNextEntry(new ZipEntry(entryName));
        if (probeLen > 0) {
            zipOut.write(copyBuffer, 0, probeLen);
        }
        int read;
        while ((read = in.read(copyBuffer)) >= 0) {
            if (read > 0) {
                zipOut.write(copyBuffer, 0, read);
            }
        }
        zipOut.closeEntry();
    }

    /**
     * Writes a file entry, automatically skipping deflation for precompressed formats or files
     * whose leading bytes do not shrink by at least 5%.
     */
    public void writeAdaptiveFile(String entryName, Path file) throws IOException {
        if (isPrecompressed(entryName)) {
            zipOut.setLevel(Deflater.NO_COMPRESSION);
            zipOut.putNextEntry(new ZipEntry(entryName));
            copyFile(file);
            zipOut.closeEntry();
            return;
        }

        try (InputStream in = Files.newInputStream(file)) {
            int probeLen = readFully(in, copyBuffer, PROBE_BYTES);
            boolean compressible = probeLen >= 1024 && isCompressible(copyBuffer, probeLen);
            zipOut.setLevel(compressible ? Deflater.BEST_SPEED : Deflater.NO_COMPRESSION);
            zipOut.putNextEntry(new ZipEntry(entryName));
            if (probeLen > 0) {
                zipOut.write(copyBuffer, 0, probeLen);
            }
            int read;
            while ((read = in.read(copyBuffer)) >= 0) {
                if (read > 0) {
                    zipOut.write(copyBuffer, 0, read);
                }
            }
            zipOut.closeEntry();
        }
    }

    public static boolean isPrecompressed(String name) {
        if (name == null) {
            return false;
        }
        int dot = name.lastIndexOf('.');
        if (dot < 0) {
            return false;
        }
        return PRECOMPRESSED_EXTENSIONS.contains(name.substring(dot).toLowerCase(Locale.ROOT));
    }

    private void copyFile(Path file) throws IOException {
        try (InputStream in = Files.newInputStream(file)) {
            int read;
            while ((read = in.read(copyBuffer)) >= 0) {
                if (read > 0) {
                    zipOut.write(copyBuffer, 0, read);
                }
            }
        }
    }

    private static int readFully(InputStream in, byte[] buf, int maxLen) throws IOException {
        int total = 0;
        while (total < maxLen) {
            int n = in.read(buf, total, maxLen - total);
            if (n < 0) {
                break;
            }
            total += n;
        }
        return total;
    }

    private boolean isCompressible(byte[] data, int len) {
        if (probeDeflater == null) {
            probeDeflater = new Deflater(Deflater.BEST_SPEED, true);
        } else {
            probeDeflater.reset();
        }
        probeDeflater.setInput(data, 0, len);
        probeDeflater.finish();
        int compressed = 0;
        int limit = (len * 95) / 100;
        while (!probeDeflater.finished()) {
            int n = probeDeflater.deflate(probeOutBuffer);
            if (n > 0) {
                compressed += n;
                if (compressed >= limit) {
                    return false;
                }
            } else if (probeDeflater.needsInput()) {
                break;
            }
        }
        return compressed < limit;
    }

    @Override
    public void close() throws IOException {
        try {
            zipOut.close();
        } finally {
            if (probeDeflater != null) {
                probeDeflater.end();
                probeDeflater = null;
            }
        }
    }
}
