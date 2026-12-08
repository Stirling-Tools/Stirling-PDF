package stirling.software.SPDF.controller.api.converters;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;

import stirling.software.common.util.CbzUtils;
import stirling.software.common.web.InMemoryMultipartFile;

class CbzUtilsTest {

    @Test
    void testIsCbzFile_ValidCbzFile() {
        InMemoryMultipartFile cbzFile =
                new InMemoryMultipartFile(
                        "file", "test.cbz", "application/zip", "test content".getBytes());

        assertTrue(CbzUtils.isCbzFile(cbzFile));
    }

    @Test
    void testIsCbzFile_ValidZipFile() {
        InMemoryMultipartFile zipFile =
                new InMemoryMultipartFile(
                        "file", "test.zip", "application/zip", "test content".getBytes());

        assertTrue(CbzUtils.isCbzFile(zipFile));
    }

    @Test
    void testIsCbzFile_InvalidFile() {
        InMemoryMultipartFile textFile =
                new InMemoryMultipartFile(
                        "file", "test.txt", "text/plain", "test content".getBytes());

        assertFalse(CbzUtils.isCbzFile(textFile));
    }

    @Test
    void testIsCbzFile_NoFilename() {
        InMemoryMultipartFile noNameFile =
                new InMemoryMultipartFile(
                        "file", null, "application/zip", "test content".getBytes());

        assertFalse(CbzUtils.isCbzFile(noNameFile));
    }

    @Test
    void testIsCbzFile_PdfFile() {
        InMemoryMultipartFile pdfFile =
                new InMemoryMultipartFile(
                        "file", "document.pdf", "application/pdf", "pdf content".getBytes());

        assertFalse(CbzUtils.isCbzFile(pdfFile));
    }

    @Test
    void testIsCbzFile_JpegFile() {
        InMemoryMultipartFile jpegFile =
                new InMemoryMultipartFile(
                        "file", "image.jpg", "image/jpeg", "jpeg content".getBytes());

        assertFalse(CbzUtils.isCbzFile(jpegFile));
    }

    @Test
    void testIsCbzFile_RarFile() {
        InMemoryMultipartFile rarFile =
                new InMemoryMultipartFile(
                        "file",
                        "archive.rar",
                        "application/x-rar-compressed",
                        "rar content".getBytes());

        assertFalse(CbzUtils.isCbzFile(rarFile));
    }

    @Test
    void testIsCbzFile_MixedCaseExtension() {
        InMemoryMultipartFile cbzFile =
                new InMemoryMultipartFile(
                        "file", "test.CBZ", "application/zip", "test content".getBytes());

        assertTrue(CbzUtils.isCbzFile(cbzFile));
    }
}
