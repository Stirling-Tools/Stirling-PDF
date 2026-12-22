package stirling.software.SPDF.controller.api.misc;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.List;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDDocumentInformation;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.common.PDMetadata;
import org.apache.xmpbox.XMPMetadata;
import org.apache.xmpbox.schema.DublinCoreSchema;
import org.apache.xmpbox.schema.XMPBasicSchema;
import org.apache.xmpbox.xml.DomXmpParser;
import org.apache.xmpbox.xml.XmpSerializer;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.core.io.Resource;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockMultipartFile;

import stirling.software.SPDF.model.api.misc.MetadataRequest;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;

/** Change Metadata must leave the Info dictionary and the XMP packet saying the same thing. */
@ExtendWith(MockitoExtension.class)
class MetadataControllerXmpTest {

    @Mock private CustomPDFDocumentFactory pdfDocumentFactory;
    @Mock private TempFileManager tempFileManager;

    @InjectMocks private MetadataController controller;

    @BeforeEach
    void setUp() throws Exception {
        lenient()
                .when(tempFileManager.createManagedTempFile(anyString()))
                .thenAnswer(
                        inv -> {
                            File f =
                                    Files.createTempFile("test", inv.<String>getArgument(0))
                                            .toFile();
                            f.deleteOnExit();
                            TempFile tf = mock(TempFile.class);
                            lenient().when(tf.getFile()).thenReturn(f);
                            lenient().when(tf.getPath()).thenReturn(f.toPath());
                            return tf;
                        });
    }

    private MockMultipartFile mockFile() {
        return new MockMultipartFile(
                "fileInput", "test.pdf", MediaType.APPLICATION_PDF_VALUE, new byte[] {1, 2, 3});
    }

    /** A one-page document whose Info and XMP both carry the old title and author. */
    private PDDocument documentWithXmp(String title, String author) throws Exception {
        PDDocument doc = new PDDocument();
        doc.addPage(new PDPage());
        PDDocumentInformation info = doc.getDocumentInformation();
        info.setTitle(title);
        info.setAuthor(author);

        XMPMetadata xmp = XMPMetadata.createXMPMetadata();
        DublinCoreSchema dc = xmp.createAndAddDublinCoreSchema();
        dc.setTitle(title);
        dc.addCreator(author);
        ByteArrayOutputStream packet = new ByteArrayOutputStream();
        new XmpSerializer().serialize(xmp, packet, true);
        PDMetadata metadata = new PDMetadata(doc);
        metadata.importXMPMetadata(packet.toByteArray());
        doc.getDocumentCatalog().setMetadata(metadata);
        return doc;
    }

    private byte[] bytesOf(ResponseEntity<Resource> response) throws IOException {
        try (var in = response.getBody().getInputStream();
                var out = new ByteArrayOutputStream()) {
            in.transferTo(out);
            return out.toByteArray();
        }
    }

    @Test
    void updateMetadataWritesTitleAndAuthorToXmpToo() throws Exception {
        MockMultipartFile file = mockFile();
        try (PDDocument doc = documentWithXmp("Old Title", "Old Author")) {
            when(pdfDocumentFactory.load(file, true)).thenReturn(doc);

            MetadataRequest request = new MetadataRequest();
            request.setFileInput(file);
            request.setTitle("New Title");
            request.setAuthor("New Author");

            ResponseEntity<Resource> response = controller.metadata(request);
            assertEquals(200, response.getStatusCode().value());

            try (PDDocument out = Loader.loadPDF(bytesOf(response))) {
                assertEquals("New Title", out.getDocumentInformation().getTitle());
                assertEquals("New Author", out.getDocumentInformation().getAuthor());
                try (var in = out.getDocumentCatalog().getMetadata().createInputStream()) {
                    DublinCoreSchema dc = new DomXmpParser().parse(in).getDublinCoreSchema();
                    assertEquals("New Title", dc.getTitle());
                    assertEquals(List.of("New Author"), dc.getCreators());
                }
            }
        }
    }

    /** A document whose XMP has a title but no dc:creator at all. */
    private PDDocument documentWithTitleOnlyXmp(String title) throws Exception {
        PDDocument doc = new PDDocument();
        doc.addPage(new PDPage());
        XMPMetadata xmp = XMPMetadata.createXMPMetadata();
        DublinCoreSchema dc = xmp.createAndAddDublinCoreSchema();
        dc.setTitle(title);
        ByteArrayOutputStream packet = new ByteArrayOutputStream();
        new XmpSerializer().serialize(xmp, packet, true);
        PDMetadata metadata = new PDMetadata(doc);
        metadata.importXMPMetadata(packet.toByteArray());
        doc.getDocumentCatalog().setMetadata(metadata);
        return doc;
    }

    @Test
    void updateMetadataCopesWithXmpWithoutCreator() throws Exception {
        MockMultipartFile file = mockFile();
        try (PDDocument doc = documentWithTitleOnlyXmp("Old Title")) {
            when(pdfDocumentFactory.load(file, true)).thenReturn(doc);

            MetadataRequest request = new MetadataRequest();
            request.setFileInput(file);
            request.setTitle("New Title");

            ResponseEntity<Resource> response = controller.metadata(request);
            assertEquals(200, response.getStatusCode().value());

            try (PDDocument out = Loader.loadPDF(bytesOf(response))) {
                try (var in = out.getDocumentCatalog().getMetadata().createInputStream()) {
                    DublinCoreSchema dc = new DomXmpParser().parse(in).getDublinCoreSchema();
                    assertEquals("New Title", dc.getTitle());
                    List<String> creators = dc.getCreators();
                    assertTrue(creators == null || creators.isEmpty());
                }
            }
        }
    }

    @Test
    void keepOmittedKeepsXmpOnlyValues() throws Exception {
        MockMultipartFile file = mockFile();
        try (PDDocument doc = documentWithTitleOnlyXmp("Xmp Only Title")) {
            when(pdfDocumentFactory.load(file, true)).thenReturn(doc);

            MetadataRequest request = new MetadataRequest();
            request.setFileInput(file);
            request.setKeywords("only-keywords");
            request.setKeepOmitted(true);

            ResponseEntity<Resource> response = controller.metadata(request);
            assertEquals(200, response.getStatusCode().value());

            try (PDDocument out = Loader.loadPDF(bytesOf(response))) {
                try (var in = out.getDocumentCatalog().getMetadata().createInputStream()) {
                    DublinCoreSchema dc = new DomXmpParser().parse(in).getDublinCoreSchema();
                    assertEquals(
                            "Xmp Only Title",
                            dc.getTitle(),
                            "keepOmitted must not blank an XMP title the Info dictionary lacks");
                }
            }
        }
    }

    @Test
    void keepOmittedKeepsXmpValuesTheInfoDictionaryStillHas() throws Exception {
        MockMultipartFile file = mockFile();
        try (PDDocument doc = documentWithXmp("Xmp Title", "Xmp Author")) {
            doc.getDocumentInformation().setTitle("Info Title");
            doc.getDocumentInformation().setAuthor("Info Author");
            when(pdfDocumentFactory.load(file, true)).thenReturn(doc);

            MetadataRequest request = new MetadataRequest();
            request.setFileInput(file);
            request.setKeywords("only-keywords");
            request.setKeepOmitted(true);

            ResponseEntity<Resource> response = controller.metadata(request);
            assertEquals(200, response.getStatusCode().value());

            try (PDDocument out = Loader.loadPDF(bytesOf(response))) {
                try (var in = out.getDocumentCatalog().getMetadata().createInputStream()) {
                    DublinCoreSchema dc = new DomXmpParser().parse(in).getDublinCoreSchema();
                    assertEquals(
                            "Xmp Title",
                            dc.getTitle(),
                            "keepOmitted must not copy the Info title over the XMP one");
                    assertEquals(List.of("Xmp Author"), dc.getCreators());
                }
            }
        }
    }

    @Test
    void emptyFieldsClearTheirXmpValues() throws Exception {
        MockMultipartFile file = mockFile();
        try (PDDocument doc = documentWithXmp("Old Title", "Old Author")) {
            when(pdfDocumentFactory.load(file, true)).thenReturn(doc);

            MetadataRequest request = new MetadataRequest();
            request.setFileInput(file);
            request.setTitle("");
            request.setAuthor("");
            request.setSubject("Kept Subject");

            ResponseEntity<Resource> response = controller.metadata(request);
            assertEquals(200, response.getStatusCode().value());

            try (PDDocument out = Loader.loadPDF(bytesOf(response))) {
                try (var in = out.getDocumentCatalog().getMetadata().createInputStream()) {
                    DublinCoreSchema dc = new DomXmpParser().parse(in).getDublinCoreSchema();
                    assertNotNull(dc);
                    assertNull(dc.getTitle(), "a cleared title must not leave an empty one");
                    List<String> creators = dc.getCreators();
                    assertTrue(creators == null || creators.isEmpty(), "creators: " + creators);
                    assertEquals("Kept Subject", dc.getDescription());
                }
            }
        }
    }

    /** A document whose XMP carries a schema XMPBox does not know. */
    private PDDocument documentWithUnreadableXmp(String packet) throws Exception {
        PDDocument doc = new PDDocument();
        doc.addPage(new PDPage());
        PDMetadata metadata = new PDMetadata(doc);
        metadata.importXMPMetadata(packet.getBytes(StandardCharsets.UTF_8));
        doc.getDocumentCatalog().setMetadata(metadata);
        return doc;
    }

    @Test
    void leavesAPacketItCannotReadStrictlyUntouched() throws Exception {
        MockMultipartFile file = mockFile();
        String packet =
                "<x:xmpmeta xmlns:x=\"adobe:ns:meta/\">\n"
                        + " <rdf:RDF xmlns:rdf=\"http://www.w3.org/1999/02/22-rdf-syntax-ns#\">\n"
                        + "  <rdf:Description rdf:about=\"\"\n"
                        + "      xmlns:dc=\"http://purl.org/dc/elements/1.1/\"\n"
                        + "      xmlns:foo=\"http://example.com/foo/\">\n"
                        + "   <dc:title><rdf:Alt><rdf:li xml:lang=\"x-default\">Old Title</rdf:li>"
                        + "</rdf:Alt></dc:title>\n"
                        + "   <foo:list><rdf:Bag><rdf:li>a</rdf:li><rdf:li>b</rdf:li></rdf:Bag>"
                        + "</foo:list>\n"
                        + "  </rdf:Description>\n"
                        + " </rdf:RDF>\n"
                        + "</x:xmpmeta>";
        try (PDDocument doc = documentWithUnreadableXmp(packet)) {
            when(pdfDocumentFactory.load(file, true)).thenReturn(doc);

            MetadataRequest request = new MetadataRequest();
            request.setFileInput(file);
            request.setTitle("New Title");

            ResponseEntity<Resource> response = controller.metadata(request);
            assertEquals(200, response.getStatusCode().value());

            try (PDDocument out = Loader.loadPDF(bytesOf(response))) {
                try (var in = out.getDocumentCatalog().getMetadata().createInputStream()) {
                    String written = new String(in.readAllBytes(), StandardCharsets.UTF_8);
                    assertTrue(written.contains("Old Title"), written);
                    assertTrue(written.contains("<rdf:li>a</rdf:li>"), written);
                }
            }
        }
    }

    @Test
    void aNewTitleReplacesTheLanguageAlternatives() throws Exception {
        MockMultipartFile file = mockFile();
        try (PDDocument doc = new PDDocument()) {
            doc.addPage(new PDPage());
            XMPMetadata xmp = XMPMetadata.createXMPMetadata();
            DublinCoreSchema dc = xmp.createAndAddDublinCoreSchema();
            dc.setTitle("Old Title");
            dc.setTitle("Alte Ueberschrift", "de-DE");
            ByteArrayOutputStream packet = new ByteArrayOutputStream();
            new XmpSerializer().serialize(xmp, packet, true);
            PDMetadata metadata = new PDMetadata(doc);
            metadata.importXMPMetadata(packet.toByteArray());
            doc.getDocumentCatalog().setMetadata(metadata);

            when(pdfDocumentFactory.load(file, true)).thenReturn(doc);

            MetadataRequest request = new MetadataRequest();
            request.setFileInput(file);
            request.setTitle("New Title");

            ResponseEntity<Resource> response = controller.metadata(request);
            assertEquals(200, response.getStatusCode().value());

            try (PDDocument out = Loader.loadPDF(bytesOf(response))) {
                try (var in = out.getDocumentCatalog().getMetadata().createInputStream()) {
                    DublinCoreSchema written = new DomXmpParser().parse(in).getDublinCoreSchema();
                    assertEquals("New Title", written.getTitle());
                    assertNull(written.getTitle("de-DE"), "the old alternative must not survive");
                }
            }
        }
    }

    @Test
    void theCreatorFieldReachesTheXmpCreatorTool() throws Exception {
        MockMultipartFile file = mockFile();
        try (PDDocument doc = new PDDocument()) {
            doc.addPage(new PDPage());
            XMPMetadata xmp = XMPMetadata.createXMPMetadata();
            xmp.createAndAddXMPBasicSchema().setCreatorTool("Old Tool");
            ByteArrayOutputStream packet = new ByteArrayOutputStream();
            new XmpSerializer().serialize(xmp, packet, true);
            PDMetadata metadata = new PDMetadata(doc);
            metadata.importXMPMetadata(packet.toByteArray());
            doc.getDocumentCatalog().setMetadata(metadata);

            when(pdfDocumentFactory.load(file, true)).thenReturn(doc);

            MetadataRequest request = new MetadataRequest();
            request.setFileInput(file);
            request.setCreator("New Tool");

            ResponseEntity<Resource> response = controller.metadata(request);
            assertEquals(200, response.getStatusCode().value());

            try (PDDocument out = Loader.loadPDF(bytesOf(response))) {
                try (var in = out.getDocumentCatalog().getMetadata().createInputStream()) {
                    XMPBasicSchema written = new DomXmpParser().parse(in).getXMPBasicSchema();
                    assertEquals("New Tool", written.getCreatorTool());
                }
            }
        }
    }

    @Test
    void updateMetadataLeavesDocumentsWithoutXmpUntouched() throws Exception {
        MockMultipartFile file = mockFile();
        try (PDDocument doc = new PDDocument()) {
            doc.addPage(new PDPage());
            when(pdfDocumentFactory.load(file, true)).thenReturn(doc);

            MetadataRequest request = new MetadataRequest();
            request.setFileInput(file);
            request.setTitle("Only Info");

            ResponseEntity<Resource> response = controller.metadata(request);
            assertEquals(200, response.getStatusCode().value());

            try (PDDocument out = Loader.loadPDF(bytesOf(response))) {
                assertEquals("Only Info", out.getDocumentInformation().getTitle());
                assertNull(out.getDocumentCatalog().getMetadata());
            }
        }
    }
}
