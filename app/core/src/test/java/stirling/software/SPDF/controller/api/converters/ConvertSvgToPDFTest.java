package stirling.software.SPDF.controller.api.converters;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.MockedStatic;
import org.mockito.Mockito;
import org.mockito.junit.jupiter.MockitoExtension;

import stirling.software.SPDF.model.api.converters.SvgToPdfRequest;
import stirling.software.SPDF.utils.SvgToPdf;
import stirling.software.common.io.ByteArrayResource;
import stirling.software.common.io.Resource;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.GeneralUtils;
import stirling.software.common.util.SvgSanitizer;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.WebResponseUtils;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.InMemoryMultipartFile;
import stirling.software.common.web.ResponseEntity;

@ExtendWith(MockitoExtension.class)
class ConvertSvgToPDFTest {
    private static ResponseEntity<Resource> streamingOk(byte[] bytes) {
        return ResponseEntity.ok(new ByteArrayResource(bytes));
    }

    private static byte[] drainBody(ResponseEntity<Resource> response) throws java.io.IOException {
        java.io.ByteArrayOutputStream baos = new java.io.ByteArrayOutputStream();
        try (java.io.InputStream __in = response.getBody().getInputStream()) {
            __in.transferTo(baos);
        }
        return baos.toByteArray();
    }

    @Mock private CustomPDFDocumentFactory pdfDocumentFactory;
    @Mock private SvgSanitizer svgSanitizer;
    @Mock private TempFileManager tempFileManager;

    @InjectMocks private ConvertSvgToPDF controller;

    @BeforeEach
    void setUp() throws Exception {
        lenient()
                .when(tempFileManager.createManagedTempFile(anyString()))
                .thenAnswer(
                        inv -> {
                            File f =
                                    Files.createTempFile("test", inv.<String>getArgument(0))
                                            .toFile();
                            TempFile tf = mock(TempFile.class);
                            lenient().when(tf.getFile()).thenReturn(f);
                            lenient().when(tf.getPath()).thenReturn(f.toPath());
                            return tf;
                        });
    }

    @Test
    void convertSvgToPdf_nullFilesReturnsBadRequest() throws java.io.IOException {
        SvgToPdfRequest request = new SvgToPdfRequest();
        request.setFileInput(null);

        ResponseEntity<Resource> response = controller.convertSvgToPdf(request);

        assertEquals(HttpStatus.BAD_REQUEST, response.getStatusCode());
        assertTrue(
                new String(drainBody(response), StandardCharsets.UTF_8)
                        .contains("No files provided"));
    }

    @Test
    void convertSvgToPdf_emptyFilesArrayReturnsBadRequest() {
        SvgToPdfRequest request = new SvgToPdfRequest();
        request.setFileInput(new InMemoryMultipartFile[0]);

        ResponseEntity<Resource> response = controller.convertSvgToPdf(request);

        assertEquals(HttpStatus.BAD_REQUEST, response.getStatusCode());
    }

    @Test
    void convertSvgToPdf_nonSvgFileSkipped() throws IOException {
        InMemoryMultipartFile txtFile =
                new InMemoryMultipartFile(
                        "fileInput", "test.txt", "text/plain", "content".getBytes());

        SvgToPdfRequest request = new SvgToPdfRequest();
        request.setFileInput(new InMemoryMultipartFile[] {txtFile});
        request.setCombineIntoSinglePdf(false);

        ResponseEntity<Resource> response = controller.convertSvgToPdf(request);

        assertEquals(HttpStatus.BAD_REQUEST, response.getStatusCode());
        assertTrue(
                new String(drainBody(response), StandardCharsets.UTF_8).contains("No valid SVG"));
    }

    @Test
    void convertSvgToPdf_emptyFileSkipped() throws IOException {
        InMemoryMultipartFile emptyFile =
                new InMemoryMultipartFile("fileInput", "test.svg", "image/svg+xml", new byte[0]);

        SvgToPdfRequest request = new SvgToPdfRequest();
        request.setFileInput(new InMemoryMultipartFile[] {emptyFile});
        request.setCombineIntoSinglePdf(false);

        ResponseEntity<Resource> response = controller.convertSvgToPdf(request);

        assertEquals(HttpStatus.BAD_REQUEST, response.getStatusCode());
    }

    @Test
    void convertSvgToPdf_singleSvgSuccess() throws Exception {
        byte[] svgContent = "<svg></svg>".getBytes();
        byte[] sanitizedSvg = "<svg>sanitized</svg>".getBytes();
        byte[] pdfBytes = "pdf-output".getBytes();
        byte[] processedPdf = "processed-pdf".getBytes();

        InMemoryMultipartFile svgFile =
                new InMemoryMultipartFile("fileInput", "drawing.svg", "image/svg+xml", svgContent);

        SvgToPdfRequest request = new SvgToPdfRequest();
        request.setFileInput(new InMemoryMultipartFile[] {svgFile});
        request.setCombineIntoSinglePdf(false);

        when(svgSanitizer.sanitize(svgContent)).thenReturn(sanitizedSvg);
        when(pdfDocumentFactory.createNewBytesBasedOnOldDocument(pdfBytes))
                .thenReturn(processedPdf);

        ResponseEntity<Resource> expectedResponse = streamingOk(processedPdf);

        try (MockedStatic<SvgToPdf> svgMock = Mockito.mockStatic(SvgToPdf.class);
                MockedStatic<GeneralUtils> guMock = Mockito.mockStatic(GeneralUtils.class);
                MockedStatic<WebResponseUtils> wrMock =
                        Mockito.mockStatic(WebResponseUtils.class)) {

            svgMock.when(() -> SvgToPdf.convert(sanitizedSvg)).thenReturn(pdfBytes);

            guMock.when(() -> GeneralUtils.generateFilename("drawing.svg", ".pdf"))
                    .thenReturn("drawing.pdf");

            wrMock.when(
                            () ->
                                    WebResponseUtils.pdfFileToWebResponse(
                                            any(TempFile.class), anyString()))
                    .thenReturn(expectedResponse);

            ResponseEntity<Resource> response = controller.convertSvgToPdf(request);

            assertEquals(HttpStatus.OK, response.getStatusCode());
        }
    }

    @Test
    void convertSvgToPdf_combinedMode() throws Exception {
        byte[] svgContent1 = "<svg>1</svg>".getBytes();
        byte[] svgContent2 = "<svg>2</svg>".getBytes();
        byte[] sanitizedSvg1 = "<svg>s1</svg>".getBytes();
        byte[] sanitizedSvg2 = "<svg>s2</svg>".getBytes();
        byte[] combinedPdf = "combined-pdf".getBytes();
        byte[] processedPdf = "processed-combined".getBytes();

        InMemoryMultipartFile svgFile1 =
                new InMemoryMultipartFile("fileInput", "a.svg", "image/svg+xml", svgContent1);
        InMemoryMultipartFile svgFile2 =
                new InMemoryMultipartFile("fileInput", "b.svg", "image/svg+xml", svgContent2);

        SvgToPdfRequest request = new SvgToPdfRequest();
        request.setFileInput(new InMemoryMultipartFile[] {svgFile1, svgFile2});
        request.setCombineIntoSinglePdf(true);

        when(svgSanitizer.sanitize(svgContent1)).thenReturn(sanitizedSvg1);
        when(svgSanitizer.sanitize(svgContent2)).thenReturn(sanitizedSvg2);
        when(pdfDocumentFactory.createNewBytesBasedOnOldDocument(combinedPdf))
                .thenReturn(processedPdf);

        ResponseEntity<Resource> expectedResponse = streamingOk(processedPdf);

        try (MockedStatic<SvgToPdf> svgMock = Mockito.mockStatic(SvgToPdf.class);
                MockedStatic<GeneralUtils> guMock = Mockito.mockStatic(GeneralUtils.class);
                MockedStatic<WebResponseUtils> wrMock =
                        Mockito.mockStatic(WebResponseUtils.class)) {

            svgMock.when(() -> SvgToPdf.combineIntoPdf(any())).thenReturn(combinedPdf);

            guMock.when(() -> GeneralUtils.generateFilename("a.svg", "_combined.pdf"))
                    .thenReturn("a_combined.pdf");

            wrMock.when(
                            () ->
                                    WebResponseUtils.pdfFileToWebResponse(
                                            any(TempFile.class), anyString()))
                    .thenReturn(expectedResponse);

            ResponseEntity<Resource> response = controller.convertSvgToPdf(request);

            assertEquals(HttpStatus.OK, response.getStatusCode());
        }
    }

    @Test
    void convertSvgToPdf_nullFilenameSkipped() throws IOException {
        InMemoryMultipartFile nullNameFile =
                new InMemoryMultipartFile("fileInput", null, "image/svg+xml", "svg".getBytes());

        SvgToPdfRequest request = new SvgToPdfRequest();
        request.setFileInput(new InMemoryMultipartFile[] {nullNameFile});
        request.setCombineIntoSinglePdf(false);

        ResponseEntity<Resource> response = controller.convertSvgToPdf(request);

        assertEquals(HttpStatus.BAD_REQUEST, response.getStatusCode());
    }

    @Test
    void convertSvgToPdf_sanitizationFailureSkipsFile() throws IOException {
        byte[] svgContent = "<svg>bad</svg>".getBytes();
        InMemoryMultipartFile svgFile =
                new InMemoryMultipartFile("fileInput", "bad.svg", "image/svg+xml", svgContent);

        SvgToPdfRequest request = new SvgToPdfRequest();
        request.setFileInput(new InMemoryMultipartFile[] {svgFile});
        request.setCombineIntoSinglePdf(false);

        when(svgSanitizer.sanitize(svgContent)).thenThrow(new IOException("sanitization error"));

        ResponseEntity<Resource> response = controller.convertSvgToPdf(request);

        assertEquals(HttpStatus.BAD_REQUEST, response.getStatusCode());
    }
}
