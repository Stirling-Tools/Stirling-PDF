package stirling.software.common.util;

import static org.junit.jupiter.api.Assertions.*;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Random;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.cos.COSStream;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class StreamingZipWriterTest {

    @TempDir Path tempDir;

    @Test
    void writeCompressedPdf_andUncompressedEntry_produceReadableZip() throws IOException {
        byte[] rawPayload =
                ("% " + "X".repeat(120) + "\n").repeat(150).getBytes(StandardCharsets.US_ASCII);
        byte[] pngPayload = new byte[] {(byte) 0x89, 'P', 'N', 'G', 0x0d, 0x0a, 0x1a, 0x0a, 1, 2};

        ByteArrayOutputStream zipBytes = new ByteArrayOutputStream();
        try (PDDocument doc = new PDDocument();
                StreamingZipWriter writer = new StreamingZipWriter(zipBytes)) {
            PDPage page = new PDPage(PDRectangle.A4);
            COSStream stream = new COSStream();
            try (OutputStream rawOut = stream.createRawOutputStream()) {
                rawOut.write(rawPayload);
            }
            page.getCOSObject().setItem(COSName.CONTENTS, stream);
            doc.addPage(page);

            writer.writeCompressedPdf("part_1.pdf", doc);
            writer.writeUncompressedEntry("image.png", out -> out.write(pngPayload));
        }

        Map<String, byte[]> entries = unzip(zipBytes.toByteArray());
        assertEquals(2, entries.size());
        assertArrayEquals(pngPayload, entries.get("image.png"));
        assertTrue(
                entries.get("part_1.pdf").length < rawPayload.length / 2,
                "Expected raw PDF content stream to be Flate-compressed");
        try (PDDocument parsed = Loader.loadPDF(entries.get("part_1.pdf"))) {
            assertEquals(1, parsed.getNumberOfPages());
            assertArrayEquals(rawPayload, parsed.getPage(0).getContents().readAllBytes());
        }
    }

    @Test
    void writeAdaptiveFile_handlesCompressibleIncompressibleAndPrecompressed() throws IOException {
        Path textFile = tempDir.resolve("compressible.txt");
        byte[] textBytes =
                "Stirling-PDF streaming zip test line\n"
                        .repeat(3000)
                        .getBytes(StandardCharsets.UTF_8);
        Files.write(textFile, textBytes);

        Path randomFile = tempDir.resolve("random.bin");
        byte[] randomBytes = new byte[128 * 1024];
        new Random(42).nextBytes(randomBytes);
        Files.write(randomFile, randomBytes);

        Path pngFile = tempDir.resolve("photo.png");
        byte[] pngBytes = new byte[4096];
        new Random(7).nextBytes(pngBytes);
        Files.write(pngFile, pngBytes);

        ByteArrayOutputStream zipBytes = new ByteArrayOutputStream();
        try (StreamingZipWriter writer = new StreamingZipWriter(zipBytes)) {
            writer.writeAdaptiveFile("compressible.txt", textFile);
            writer.writeAdaptiveFile("random.bin", randomFile);
            writer.writeAdaptiveFile("photo.png", pngFile);
        }

        assertTrue(StreamingZipWriter.isPrecompressed("photo.PNG"));
        assertFalse(StreamingZipWriter.isPrecompressed("report.pdf"));

        Map<String, byte[]> entries = unzip(zipBytes.toByteArray());
        assertArrayEquals(textBytes, entries.get("compressible.txt"));
        assertArrayEquals(randomBytes, entries.get("random.bin"));
        assertArrayEquals(pngBytes, entries.get("photo.png"));
        assertTrue(
                zipBytes.size() < textBytes.length + randomBytes.length + pngBytes.length - 50_000,
                "Expected compressible text entry to deflate cleanly");
    }

    private static Map<String, byte[]> unzip(byte[] data) throws IOException {
        Map<String, byte[]> result = new LinkedHashMap<>();
        try (ZipInputStream zis = new ZipInputStream(new ByteArrayInputStream(data))) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                result.put(entry.getName(), zis.readAllBytes());
                zis.closeEntry();
            }
        }
        return result;
    }
}
