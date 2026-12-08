package stirling.software.SPDF.controller.api.converters;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;

import stirling.software.common.util.CbrUtils;
import stirling.software.common.web.InMemoryMultipartFile;

class CbrUtilsTest {

    @Test
    void testIsCbrFile_ValidCbrFile() {
        InMemoryMultipartFile cbrFile =
                new InMemoryMultipartFile(
                        "file",
                        "test.cbr",
                        "application/x-rar-compressed",
                        "test content".getBytes());

        assertTrue(CbrUtils.isCbrFile(cbrFile));
    }

    @Test
    void testIsCbrFile_ValidRarFile() {
        InMemoryMultipartFile rarFile =
                new InMemoryMultipartFile(
                        "file",
                        "test.rar",
                        "application/x-rar-compressed",
                        "test content".getBytes());

        assertTrue(CbrUtils.isCbrFile(rarFile));
    }

    @Test
    void testIsCbrFile_InvalidFile() {
        InMemoryMultipartFile textFile =
                new InMemoryMultipartFile(
                        "file", "test.txt", "text/plain", "test content".getBytes());

        assertFalse(CbrUtils.isCbrFile(textFile));
    }

    @Test
    void testIsCbrFile_NoFilename() {
        InMemoryMultipartFile noNameFile =
                new InMemoryMultipartFile(
                        "file", null, "application/x-rar-compressed", "test content".getBytes());

        assertFalse(CbrUtils.isCbrFile(noNameFile));
    }

    @Test
    void testIsCbrFile_PdfFile() {
        InMemoryMultipartFile pdfFile =
                new InMemoryMultipartFile(
                        "file", "document.pdf", "application/pdf", "pdf content".getBytes());

        assertFalse(CbrUtils.isCbrFile(pdfFile));
    }

    @Test
    void testIsCbrFile_JpegFile() {
        InMemoryMultipartFile jpegFile =
                new InMemoryMultipartFile(
                        "file", "image.jpg", "image/jpeg", "jpeg content".getBytes());

        assertFalse(CbrUtils.isCbrFile(jpegFile));
    }

    @Test
    void testIsCbrFile_ZipFile() {
        InMemoryMultipartFile zipFile =
                new InMemoryMultipartFile(
                        "file", "archive.zip", "application/zip", "zip content".getBytes());

        assertFalse(CbrUtils.isCbrFile(zipFile));
    }

    @Test
    void testIsCbrFile_MixedCaseExtension() {
        InMemoryMultipartFile cbrFile =
                new InMemoryMultipartFile(
                        "file",
                        "test.CBR",
                        "application/x-rar-compressed",
                        "test content".getBytes());

        assertTrue(CbrUtils.isCbrFile(cbrFile));
    }
}
