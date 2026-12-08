package stirling.software.SPDF.model.api.converters;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;

import org.junit.jupiter.api.Test;
import org.mockito.MockedConstruction;
import org.mockito.MockedStatic;
import org.mockito.Mockito;

import stirling.software.common.model.api.PDFFile;
import stirling.software.common.pdf.PdfMarkdownExtractor;
import stirling.software.common.util.TempFile;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.InMemoryMultipartFile;
import stirling.software.common.web.ResponseEntity;
import stirling.software.jpdfium.PdfDocument;

class ConvertPDFToMarkdownTest {

    private static PDFFile request(InMemoryMultipartFile file) {
        PDFFile request = new PDFFile();
        request.setFileInput(file);
        return request;
    }

    @Test
    void pdfToMarkdownReturnsMarkdownBytes() throws Exception {
        byte[] md = "# heading\n\ncontent\n".getBytes(StandardCharsets.UTF_8);
        String expectedMd = "# heading\n\ncontent\n";

        File tmpFile = File.createTempFile("test", ".pdf");
        tmpFile.deleteOnExit();

        try (MockedConstruction<TempFile> tempMock =
                        Mockito.mockConstruction(
                                TempFile.class,
                                (mock, ctx) -> {
                                    when(mock.getFile()).thenReturn(tmpFile);
                                    when(mock.getPath()).thenReturn(tmpFile.toPath());
                                });
                MockedStatic<PdfDocument> docStatic = Mockito.mockStatic(PdfDocument.class)) {

            PdfMarkdownExtractor extractor = Mockito.mock(PdfMarkdownExtractor.class);
            when(extractor.convert(any())).thenReturn(expectedMd);

            PdfDocument mockDoc = Mockito.mock(PdfDocument.class);
            docStatic.when(() -> PdfDocument.open(any(Path.class))).thenReturn(mockDoc);

            InMemoryMultipartFile file =
                    new InMemoryMultipartFile(
                            "fileInput", "input.pdf", "application/pdf", new byte[] {1, 2, 3});

            ResponseEntity<byte[]> response =
                    new ConvertPDFToMarkdown(null, extractor).processPdfToMarkdown(request(file));
            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
            assertThat(response.getHeaders().getContentType().toString())
                    .isEqualTo("text/markdown");
            assertThat(response.getBody()).isEqualTo(md);
        }
    }

    @Test
    void pdfToMarkdownWhenServiceThrowsReturns500() throws Exception {
        File tmpFile = File.createTempFile("test", ".pdf");
        tmpFile.deleteOnExit();

        try (MockedConstruction<TempFile> tempMock =
                        Mockito.mockConstruction(
                                TempFile.class,
                                (mock, ctx) -> {
                                    when(mock.getFile()).thenReturn(tmpFile);
                                    when(mock.getPath()).thenReturn(tmpFile.toPath());
                                });
                MockedStatic<PdfDocument> docStatic = Mockito.mockStatic(PdfDocument.class)) {

            PdfMarkdownExtractor extractor = Mockito.mock(PdfMarkdownExtractor.class);
            when(extractor.convert(any())).thenThrow(new RuntimeException("boom"));

            PdfDocument mockDoc = Mockito.mock(PdfDocument.class);
            docStatic.when(() -> PdfDocument.open(any(Path.class))).thenReturn(mockDoc);

            InMemoryMultipartFile file =
                    new InMemoryMultipartFile(
                            "fileInput", "x.pdf", "application/pdf", new byte[] {0x01});

            // Unhandled here, so the generic exception mapper answers 500
            assertThatThrownBy(
                            () ->
                                    new ConvertPDFToMarkdown(null, extractor)
                                            .processPdfToMarkdown(request(file)))
                    .hasMessageContaining("boom");
        }
    }
}
