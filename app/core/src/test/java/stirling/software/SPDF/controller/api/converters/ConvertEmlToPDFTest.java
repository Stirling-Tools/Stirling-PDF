package stirling.software.SPDF.controller.api.converters;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.mock;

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

import stirling.software.SPDF.service.OfficeToPdfService;
import stirling.software.common.io.ByteArrayResource;
import stirling.software.common.io.Resource;
import stirling.software.common.model.api.converters.EmlToPdfRequest;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.CustomHtmlSanitizer;
import stirling.software.common.util.EmlToPdf;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.WebResponseUtils;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.InMemoryMultipartFile;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.ResponseEntity;

@ExtendWith(MockitoExtension.class)
class ConvertEmlToPDFTest {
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
    @Mock private TempFileManager tempFileManager;
    @Mock private CustomHtmlSanitizer customHtmlSanitizer;
    @Mock private OfficeToPdfService officeToPdfService;

    @InjectMocks private ConvertEmlToPDF controller;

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
    void convertEmlToPdf_emptyFileReturnsBadRequest() throws java.io.IOException {
        InMemoryMultipartFile emptyFile =
                new InMemoryMultipartFile("fileInput", "test.eml", "message/rfc822", new byte[0]);

        EmlToPdfRequest request = new EmlToPdfRequest();
        request.setFileInput(emptyFile);

        ResponseEntity<Resource> response = controller.convertEmlToPdf(request);

        assertEquals(HttpStatus.BAD_REQUEST, response.getStatusCode());
        assertTrue(
                new String(drainBody(response), StandardCharsets.UTF_8)
                        .contains("No file provided"));
    }

    @Test
    void convertEmlToPdf_nullFilenameReturnsBadRequest() throws java.io.IOException {
        InMemoryMultipartFile file =
                new InMemoryMultipartFile(
                        "fileInput", null, "message/rfc822", "content".getBytes());

        EmlToPdfRequest request = new EmlToPdfRequest();
        request.setFileInput(file);

        ResponseEntity<Resource> response = controller.convertEmlToPdf(request);

        assertEquals(HttpStatus.BAD_REQUEST, response.getStatusCode());
        assertTrue(
                new String(drainBody(response), StandardCharsets.UTF_8).contains("valid filename"));
    }

    @Test
    void convertEmlToPdf_emptyFilenameReturnsBadRequest() {
        InMemoryMultipartFile file =
                new InMemoryMultipartFile(
                        "fileInput", "   ", "message/rfc822", "content".getBytes());

        EmlToPdfRequest request = new EmlToPdfRequest();
        request.setFileInput(file);

        ResponseEntity<Resource> response = controller.convertEmlToPdf(request);

        assertEquals(HttpStatus.BAD_REQUEST, response.getStatusCode());
    }

    @Test
    void convertEmlToPdf_invalidFileTypeReturnsBadRequest() throws java.io.IOException {
        InMemoryMultipartFile file =
                new InMemoryMultipartFile(
                        "fileInput", "test.txt", "text/plain", "content".getBytes());

        EmlToPdfRequest request = new EmlToPdfRequest();
        request.setFileInput(file);

        ResponseEntity<Resource> response = controller.convertEmlToPdf(request);

        assertEquals(HttpStatus.BAD_REQUEST, response.getStatusCode());
        assertTrue(
                new String(drainBody(response), StandardCharsets.UTF_8)
                        .contains("valid EML or MSG"));
    }

    @Test
    void convertEmlToPdf_successfulPdfConversion() throws Exception {
        byte[] pdfBytes = "fake-pdf-content".getBytes();
        InMemoryMultipartFile file =
                new InMemoryMultipartFile(
                        "fileInput", "test.eml", "message/rfc822", "email content".getBytes());

        EmlToPdfRequest request = new EmlToPdfRequest();
        request.setFileInput(file);

        ResponseEntity<Resource> expectedResponse = streamingOk(pdfBytes);

        try (MockedStatic<EmlToPdf> emlMock = Mockito.mockStatic(EmlToPdf.class);
                MockedStatic<WebResponseUtils> wrMock =
                        Mockito.mockStatic(WebResponseUtils.class)) {

            emlMock.when(
                            () ->
                                    EmlToPdf.convertEmlToPdf(
                                            eq(request),
                                            any(byte[].class),
                                            eq(pdfDocumentFactory),
                                            eq(customHtmlSanitizer),
                                            any()))
                    .thenReturn(pdfBytes);

            wrMock.when(
                            () ->
                                    WebResponseUtils.pdfFileToWebResponse(
                                            any(TempFile.class), anyString()))
                    .thenReturn(expectedResponse);

            ResponseEntity<Resource> response = controller.convertEmlToPdf(request);

            assertEquals(HttpStatus.OK, response.getStatusCode());
            assertArrayEquals(pdfBytes, drainBody(response));
        }
    }

    @Test
    void convertEmlToPdf_downloadHtmlMode() throws Exception {
        String htmlContent = "<html><body>email</body></html>";
        InMemoryMultipartFile file =
                new InMemoryMultipartFile(
                        "fileInput", "test.eml", "message/rfc822", "email content".getBytes());

        EmlToPdfRequest request = new EmlToPdfRequest();
        request.setFileInput(file);
        request.setDownloadHtml(true);

        ResponseEntity<Resource> expectedResponse =
                streamingOk(htmlContent.getBytes(StandardCharsets.UTF_8));

        try (MockedStatic<EmlToPdf> emlMock = Mockito.mockStatic(EmlToPdf.class);
                MockedStatic<WebResponseUtils> wrMock =
                        Mockito.mockStatic(WebResponseUtils.class)) {

            emlMock.when(
                            () ->
                                    EmlToPdf.convertEmlToHtml(
                                            any(byte[].class),
                                            eq(request),
                                            eq(customHtmlSanitizer)))
                    .thenReturn(htmlContent);

            wrMock.when(
                            () ->
                                    WebResponseUtils.fileToWebResponse(
                                            any(TempFile.class), anyString(), any(MediaType.class)))
                    .thenReturn(expectedResponse);

            ResponseEntity<Resource> response = controller.convertEmlToPdf(request);

            assertEquals(HttpStatus.OK, response.getStatusCode());
        }
    }

    @Test
    void convertEmlToPdf_htmlConversionFailureReturnsError() throws Exception {
        InMemoryMultipartFile file =
                new InMemoryMultipartFile(
                        "fileInput", "test.eml", "message/rfc822", "email content".getBytes());

        EmlToPdfRequest request = new EmlToPdfRequest();
        request.setFileInput(file);
        request.setDownloadHtml(true);

        try (MockedStatic<EmlToPdf> emlMock = Mockito.mockStatic(EmlToPdf.class)) {

            emlMock.when(
                            () ->
                                    EmlToPdf.convertEmlToHtml(
                                            any(byte[].class),
                                            eq(request),
                                            eq(customHtmlSanitizer)))
                    .thenThrow(new IOException("Parse error: <b>&</b>"));

            ResponseEntity<Resource> response = controller.convertEmlToPdf(request);

            assertEquals(HttpStatus.INTERNAL_SERVER_ERROR, response.getStatusCode());
            assertEquals(
                    new MediaType(MediaType.TEXT_PLAIN, StandardCharsets.UTF_8),
                    response.getHeaders().getContentType());
            String body = new String(drainBody(response), StandardCharsets.UTF_8);
            assertTrue(body.contains("HTML conversion failed"));
            assertTrue(body.contains("&lt;b&gt;&amp;&lt;/b&gt;"));
            assertFalse(body.contains("<b>"));
        }
    }

    @Test
    void convertEmlToPdf_nullPdfOutputReturnsError() throws Exception {
        InMemoryMultipartFile file =
                new InMemoryMultipartFile(
                        "fileInput", "test.eml", "message/rfc822", "email content".getBytes());

        EmlToPdfRequest request = new EmlToPdfRequest();
        request.setFileInput(file);

        try (MockedStatic<EmlToPdf> emlMock = Mockito.mockStatic(EmlToPdf.class)) {

            emlMock.when(() -> EmlToPdf.convertEmlToPdf(any(), any(), any(), any(), any()))
                    .thenReturn(null);

            ResponseEntity<Resource> response = controller.convertEmlToPdf(request);

            assertEquals(HttpStatus.INTERNAL_SERVER_ERROR, response.getStatusCode());
            assertTrue(
                    new String(drainBody(response), StandardCharsets.UTF_8)
                            .contains("empty output"));
        }
    }

    @Test
    void convertEmlToPdf_msgFileAccepted() throws Exception {
        byte[] pdfBytes = "fake-pdf".getBytes();
        InMemoryMultipartFile file =
                new InMemoryMultipartFile(
                        "fileInput",
                        "outlook.msg",
                        "application/vnd.ms-outlook",
                        "msg content".getBytes());

        EmlToPdfRequest request = new EmlToPdfRequest();
        request.setFileInput(file);

        ResponseEntity<Resource> expectedResponse = streamingOk(pdfBytes);

        try (MockedStatic<EmlToPdf> emlMock = Mockito.mockStatic(EmlToPdf.class);
                MockedStatic<WebResponseUtils> wrMock =
                        Mockito.mockStatic(WebResponseUtils.class)) {

            emlMock.when(() -> EmlToPdf.convertEmlToPdf(any(), any(), any(), any(), any()))
                    .thenReturn(pdfBytes);

            wrMock.when(
                            () ->
                                    WebResponseUtils.pdfFileToWebResponse(
                                            any(TempFile.class), anyString()))
                    .thenReturn(expectedResponse);

            ResponseEntity<Resource> response = controller.convertEmlToPdf(request);

            assertEquals(HttpStatus.OK, response.getStatusCode());
        }
    }

    @Test
    void convertEmlToPdf_interruptedExceptionReturnsError() throws Exception {
        InMemoryMultipartFile file =
                new InMemoryMultipartFile(
                        "fileInput", "test.eml", "message/rfc822", "email content".getBytes());

        EmlToPdfRequest request = new EmlToPdfRequest();
        request.setFileInput(file);

        try (MockedStatic<EmlToPdf> emlMock = Mockito.mockStatic(EmlToPdf.class)) {

            emlMock.when(() -> EmlToPdf.convertEmlToPdf(any(), any(), any(), any(), any()))
                    .thenThrow(new InterruptedException("interrupted"));

            ResponseEntity<Resource> response = controller.convertEmlToPdf(request);

            assertEquals(HttpStatus.INTERNAL_SERVER_ERROR, response.getStatusCode());
            assertTrue(
                    new String(drainBody(response), StandardCharsets.UTF_8)
                            .contains("interrupted"));
        }
    }
}
