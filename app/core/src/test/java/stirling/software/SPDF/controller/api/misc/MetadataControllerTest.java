package stirling.software.SPDF.controller.api.misc;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.cos.COSDictionary;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDDocumentCatalog;
import org.apache.pdfbox.pdmodel.PDDocumentInformation;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.common.PDMetadata;
import org.apache.xmpbox.XMPMetadata;
import org.apache.xmpbox.schema.AdobePDFSchema;
import org.apache.xmpbox.schema.DublinCoreSchema;
import org.apache.xmpbox.xml.XmpSerializer;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.http.MediaType;
import org.springframework.web.multipart.MultipartFile;

import stirling.software.SPDF.model.api.misc.MetadataRequest;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.TempFileRegistry;
import stirling.software.common.util.XmpUtils;

@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class MetadataControllerTest {

    @Mock private CustomPDFDocumentFactory pdfDocumentFactory;
    @InjectMocks private MetadataController metadataController;

    @TempDir private Path responseDirectory;

    private PDDocument mockDocument;
    private PDDocumentInformation mockInfo;
    private PDDocumentCatalog mockCatalog;
    private MultipartFile mockFile;

    @BeforeEach
    void setUp() throws IOException {
        mockDocument = mock(PDDocument.class);
        mockInfo = mock(PDDocumentInformation.class);
        mockCatalog = mock(PDDocumentCatalog.class);
        mockFile = mock(MultipartFile.class);

        when(mockFile.getOriginalFilename()).thenReturn("test.pdf");
    }

    @Test
    void testCheckUndefined_returnsNullForUndefined() throws Exception {
        var method = MetadataController.class.getDeclaredMethod("checkUndefined", String.class);
        method.setAccessible(true);
        assertNull(method.invoke(metadataController, "undefined"));
    }

    @Test
    void testCheckUndefined_returnsValueForNonUndefined() throws Exception {
        var method = MetadataController.class.getDeclaredMethod("checkUndefined", String.class);
        method.setAccessible(true);
        assertEquals("hello", method.invoke(metadataController, "hello"));
    }

    @Test
    void testCheckUndefined_returnsNullForNull() throws Exception {
        var method = MetadataController.class.getDeclaredMethod("checkUndefined", String.class);
        method.setAccessible(true);
        assertNull(method.invoke(metadataController, (String) null));
    }

    @Test
    void testMetadata_deleteAllClearsAllMetadata() throws Exception {
        when(pdfDocumentFactory.load(any(MultipartFile.class), eq(true))).thenReturn(mockDocument);
        when(mockDocument.getDocumentInformation()).thenReturn(mockInfo);
        when(mockInfo.getMetadataKeys()).thenReturn(java.util.Collections.emptySet());
        when(mockDocument.getDocumentCatalog()).thenReturn(mockCatalog);
        COSDictionary cosDict = mock(COSDictionary.class);
        when(mockCatalog.getCOSObject()).thenReturn(cosDict);

        MetadataRequest request = new MetadataRequest();
        request.setFileInput(mockFile);
        request.setDeleteAll(true);

        try {
            metadataController.metadata(request);
        } catch (Exception e) {
            // WebResponseUtils.pdfDocToWebResponse may fail in test context
            // but we verify the delete-all logic executed
        }

        verify(mockInfo).getMetadataKeys();
        verify(cosDict, times(2)).removeItem(any());
    }

    @Test
    void testMetadata_setsStandardFieldsWhenNotDeleteAll() throws Exception {
        when(pdfDocumentFactory.load(any(MultipartFile.class), eq(true))).thenReturn(mockDocument);
        when(mockDocument.getDocumentInformation()).thenReturn(mockInfo);
        when(mockDocument.getDocumentCatalog()).thenReturn(mockCatalog);

        MetadataRequest request = new MetadataRequest();
        request.setFileInput(mockFile);
        request.setDeleteAll(false);
        request.setAuthor("TestAuthor");
        request.setTitle("TestTitle");
        request.setSubject("TestSubject");
        request.setKeywords("key1,key2");
        request.setCreator("TestCreator");
        request.setProducer("TestProducer");
        request.setTrapped("True");
        request.setAllRequestParams(new HashMap<>());

        try {
            metadataController.metadata(request);
        } catch (Exception e) {
            // Expected - pdfDocToWebResponse may fail
        }

        verify(mockInfo).setAuthor("TestAuthor");
        verify(mockInfo).setTitle("TestTitle");
        verify(mockInfo).setSubject("TestSubject");
        verify(mockInfo).setKeywords("key1,key2");
        verify(mockInfo).setCreator("TestCreator");
        verify(mockInfo).setProducer("TestProducer");
        verify(mockInfo).setTrapped("True");
    }

    @Test
    void keepOmittedKeepsTheFieldsARequestLeavesOut() throws Exception {
        PDDocument source = new PDDocument();
        source.addPage(new PDPage());
        PDDocumentInformation info = source.getDocumentInformation();
        info.setAuthor("Original Author");
        info.setSubject("Original Subject");
        info.getCOSObject().setString(COSName.CREATION_DATE, "D:20250102030405Z");

        MetadataRequest request = new MetadataRequest();
        request.setFileInput(mockFile);
        request.setKeepOmitted(true);
        request.setTitle("New Title");

        try (PDDocument result = writeMetadata(source, request)) {
            PDDocumentInformation updated = result.getDocumentInformation();
            assertEquals("New Title", updated.getTitle());
            assertEquals("Original Author", updated.getAuthor());
            assertEquals("Original Subject", updated.getSubject());
            assertEquals(
                    "D:20250102030405Z", updated.getCOSObject().getString(COSName.CREATION_DATE));
        }
    }

    @Test
    void keepOmittedPreservesPartialAndUnparseableDateEntriesVerbatim() throws Exception {
        PDDocument source = new PDDocument();
        source.addPage(new PDPage());
        source.getDocumentInformation().getCOSObject().setString(COSName.CREATION_DATE, "D:202501");
        source.getDocumentInformation().getCOSObject().setString(COSName.MOD_DATE, "unparseable");
        MetadataRequest request = new MetadataRequest();
        request.setFileInput(mockFile);
        request.setKeepOmitted(true);
        request.setTitle("New Title");

        try (PDDocument result = writeMetadata(source, request)) {
            COSDictionary info = result.getDocumentInformation().getCOSObject();
            assertEquals("D:202501", info.getString(COSName.CREATION_DATE));
            assertEquals("unparseable", info.getString(COSName.MOD_DATE));
        }
    }

    @Test
    void keepOmittedPreservesAnUnrecognizedTrappedEntry() throws Exception {
        PDDocument source = new PDDocument();
        source.addPage(new PDPage());
        source.getDocumentInformation().getCOSObject().setName(COSName.TRAPPED, "Maybe");
        MetadataRequest request = new MetadataRequest();
        request.setFileInput(mockFile);
        request.setKeepOmitted(true);
        request.setTitle("New Title");

        try (PDDocument result = writeMetadata(source, request)) {
            assertEquals("New Title", result.getDocumentInformation().getTitle());
            assertEquals(
                    "Maybe",
                    result.getDocumentInformation()
                            .getCOSObject()
                            .getNameAsString(COSName.TRAPPED));
        }
    }

    @Test
    void keepOmittedCanReplaceATrappedEntry() throws Exception {
        PDDocument source = new PDDocument();
        source.addPage(new PDPage());
        source.getDocumentInformation().getCOSObject().setName(COSName.TRAPPED, "Maybe");
        MetadataRequest request = new MetadataRequest();
        request.setFileInput(mockFile);
        request.setKeepOmitted(true);
        request.setTrapped("True");

        try (PDDocument result = writeMetadata(source, request)) {
            assertEquals("True", result.getDocumentInformation().getTrapped());
        }
    }

    @Test
    void keepOmittedIgnoresCustomPairsNamedAfterStandardFields() throws Exception {
        PDDocument source = new PDDocument();
        source.addPage(new PDPage());
        source.getDocumentInformation().getCOSObject().setName(COSName.TRAPPED, "Maybe");
        source.getDocumentInformation().getCOSObject().setString(COSName.CREATION_DATE, "D:202501");
        Map<String, String> params = new HashMap<>();
        params.put("customKey1", "Trapped");
        params.put("customValue1", "True");
        params.put("customKey2", "creationdate");
        params.put("customValue2", "not a date");
        params.put("customKey3", "Department");
        params.put("customValue3", "Legal");
        MetadataRequest request = new MetadataRequest();
        request.setFileInput(mockFile);
        request.setKeepOmitted(true);
        request.setAllRequestParams(params);

        try (PDDocument result = writeMetadata(source, request)) {
            COSDictionary info = result.getDocumentInformation().getCOSObject();
            assertEquals("Maybe", info.getNameAsString(COSName.TRAPPED));
            assertEquals("D:202501", info.getString(COSName.CREATION_DATE));
            assertEquals(
                    "Legal", result.getDocumentInformation().getCustomMetadataValue("Department"));
        }
    }

    @Test
    void deleteAllClearsDatesEvenWhenKeepOmittedIsEnabled() throws Exception {
        PDDocument source = new PDDocument();
        source.addPage(new PDPage());
        source.getDocumentInformation().setAuthor("Original Author");
        source.getDocumentInformation().getCOSObject().setString(COSName.CREATION_DATE, "D:202501");
        source.getDocumentInformation().getCOSObject().setString(COSName.MOD_DATE, "unparseable");
        source.getDocumentInformation().getCOSObject().setName(COSName.TRAPPED, "Maybe");
        MetadataRequest request = new MetadataRequest();
        request.setFileInput(mockFile);
        request.setKeepOmitted(true);
        request.setDeleteAll(true);

        try (PDDocument result = writeMetadata(source, request)) {
            PDDocumentInformation info = result.getDocumentInformation();
            assertNull(info.getAuthor());
            assertNull(info.getCOSObject().getItem(COSName.CREATION_DATE));
            assertNull(info.getCOSObject().getItem(COSName.MOD_DATE));
            assertNull(info.getCOSObject().getItem(COSName.TRAPPED));
        }
    }

    @Test
    void testMetadata_undefinedFieldsSetToNull() throws Exception {
        when(pdfDocumentFactory.load(any(MultipartFile.class), eq(true))).thenReturn(mockDocument);
        when(mockDocument.getDocumentInformation()).thenReturn(mockInfo);
        when(mockDocument.getDocumentCatalog()).thenReturn(mockCatalog);

        MetadataRequest request = new MetadataRequest();
        request.setFileInput(mockFile);
        request.setDeleteAll(false);
        request.setAuthor("undefined");
        request.setTitle("undefined");
        request.setAllRequestParams(new HashMap<>());

        try {
            metadataController.metadata(request);
        } catch (Exception e) {
            // Expected
        }

        verify(mockInfo).setAuthor(null);
        verify(mockInfo).setTitle(null);
    }

    @Test
    void testMetadata_customParamsAreSet() throws Exception {
        when(pdfDocumentFactory.load(any(MultipartFile.class), eq(true))).thenReturn(mockDocument);
        when(mockDocument.getDocumentInformation()).thenReturn(mockInfo);
        when(mockDocument.getDocumentCatalog()).thenReturn(mockCatalog);

        Map<String, String> params = new HashMap<>();
        params.put("customKey1", "myKey");
        params.put("customValue1", "myValue");

        MetadataRequest request = new MetadataRequest();
        request.setFileInput(mockFile);
        request.setDeleteAll(false);
        request.setAllRequestParams(params);

        try {
            metadataController.metadata(request);
        } catch (Exception e) {
            // Expected
        }

        verify(mockInfo).setCustomMetadataValue("myKey", "myValue");
    }

    @Test
    void testMetadata_nullAllRequestParamsDefaultsToEmptyMap() throws Exception {
        when(pdfDocumentFactory.load(any(MultipartFile.class), eq(true))).thenReturn(mockDocument);
        when(mockDocument.getDocumentInformation()).thenReturn(mockInfo);
        when(mockDocument.getDocumentCatalog()).thenReturn(mockCatalog);

        MetadataRequest request = new MetadataRequest();
        request.setFileInput(mockFile);
        request.setDeleteAll(false);
        request.setAllRequestParams(null);

        try {
            metadataController.metadata(request);
        } catch (Exception e) {
            // Expected
        }

        // Should not throw NPE - null params handled gracefully
        verify(mockDocument).setDocumentInformation(mockInfo);
    }

    @Test
    void testMetadata_nonStandardKeyIsSetAsCustomMetadata() throws Exception {
        when(pdfDocumentFactory.load(any(MultipartFile.class), eq(true))).thenReturn(mockDocument);
        when(mockDocument.getDocumentInformation()).thenReturn(mockInfo);
        when(mockDocument.getDocumentCatalog()).thenReturn(mockCatalog);

        Map<String, String> params = new HashMap<>();
        params.put("MyCustomField", "MyCustomValue");

        MetadataRequest request = new MetadataRequest();
        request.setFileInput(mockFile);
        request.setDeleteAll(false);
        request.setAllRequestParams(params);

        try {
            metadataController.metadata(request);
        } catch (Exception e) {
            // Expected
        }

        verify(mockInfo).setCustomMetadataValue("MyCustomField", "MyCustomValue");
    }

    @Test
    void testMetadata_ioExceptionOnLoad() throws Exception {
        when(pdfDocumentFactory.load(any(MultipartFile.class), eq(true)))
                .thenThrow(new IOException("corrupt"));

        MetadataRequest request = new MetadataRequest();
        request.setFileInput(mockFile);
        request.setDeleteAll(false);
        request.setAllRequestParams(new HashMap<>());

        assertThrows(IOException.class, () -> metadataController.metadata(request));
    }

    @Test
    void testMetadata_standardKeysAreIgnoredInCustomParams() throws Exception {
        when(pdfDocumentFactory.load(any(MultipartFile.class), eq(true))).thenReturn(mockDocument);
        when(mockDocument.getDocumentInformation()).thenReturn(mockInfo);
        when(mockDocument.getDocumentCatalog()).thenReturn(mockCatalog);

        Map<String, String> params = new HashMap<>();
        params.put("Author", "ShouldBeIgnored");
        params.put("Title", "ShouldBeIgnored");
        params.put("Subject", "ShouldBeIgnored");

        MetadataRequest request = new MetadataRequest();
        request.setFileInput(mockFile);
        request.setDeleteAll(false);
        request.setAllRequestParams(params);

        try {
            metadataController.metadata(request);
        } catch (Exception e) {
            // Expected
        }

        // Standard keys in allRequestParams should not be set via setCustomMetadataValue
        verify(mockInfo, never()).setCustomMetadataValue(eq("Author"), any());
        verify(mockInfo, never()).setCustomMetadataValue(eq("Title"), any());
        verify(mockInfo, never()).setCustomMetadataValue(eq("Subject"), any());
    }

    @Test
    void testMetadata_deleteAll_nullDeleteAllDefaultsToFalse() throws Exception {
        when(pdfDocumentFactory.load(any(MultipartFile.class), eq(true))).thenReturn(mockDocument);
        when(mockDocument.getDocumentInformation()).thenReturn(mockInfo);
        when(mockDocument.getDocumentCatalog()).thenReturn(mockCatalog);

        MetadataRequest request = new MetadataRequest();
        request.setFileInput(mockFile);
        request.setDeleteAll(null); // null should be treated as false
        request.setAllRequestParams(new HashMap<>());

        try {
            metadataController.metadata(request);
        } catch (Exception e) {
            // Expected
        }

        // Should not call getMetadataKeys (that's only done when deleteAll=true)
        verify(mockInfo, never()).getMetadataKeys();
    }

    @Test
    void testMetadata_creationDateSet() throws Exception {
        when(pdfDocumentFactory.load(any(MultipartFile.class), eq(true))).thenReturn(mockDocument);
        when(mockDocument.getDocumentInformation()).thenReturn(mockInfo);
        when(mockDocument.getDocumentCatalog()).thenReturn(mockCatalog);

        MetadataRequest request = new MetadataRequest();
        request.setFileInput(mockFile);
        request.setDeleteAll(false);
        request.setCreationDate("2023/10/01 12:00:00");
        request.setAllRequestParams(new HashMap<>());

        try {
            metadataController.metadata(request);
        } catch (Exception e) {
            // Expected
        }

        verify(mockInfo).setCreationDate(any());
    }

    private PDDocument writeMetadata(PDDocument source, MetadataRequest request)
            throws IOException {
        when(pdfDocumentFactory.load(mockFile, true)).thenReturn(source);
        TempFileRegistry registry = mock(TempFileRegistry.class);
        when(registry.register(any(File.class)))
                .thenAnswer(invocation -> invocation.getArgument(0));
        ApplicationProperties properties = new ApplicationProperties();
        properties.getSystem().getTempFileManagement().setBaseTmpDir(responseDirectory.toString());
        MetadataController controller =
                new MetadataController(
                        pdfDocumentFactory, new TempFileManager(registry, properties));
        var response = controller.metadata(request);
        assertEquals(200, response.getStatusCode().value());
        assertEquals(MediaType.APPLICATION_PDF, response.getHeaders().getContentType());
        assertNotNull(response.getBody());
        try (InputStream content = response.getBody().getInputStream()) {
            return Loader.loadPDF(content.readAllBytes());
        }
    }

    @Test
    void metadataMirrorsTheInfoValuesIntoTheExistingXmpPacket() throws Exception {
        PDDocument source = new PDDocument();
        source.addPage(new PDPage());
        source.getDocumentInformation().setTitle("Old Title");
        source.getDocumentInformation().setAuthor("Old Author");
        attachXmp(source, "Old Title", "Old Author", "Old Subject", "old,keywords");

        MetadataRequest request = new MetadataRequest();
        request.setFileInput(mockFile);
        request.setTitle("New Title");
        request.setAuthor("New Author");
        request.setSubject("New Subject");
        request.setKeywords("new,keywords");
        request.setProducer("New Producer");
        request.setAllRequestParams(new HashMap<>());

        try (PDDocument result = writeMetadata(source, request)) {
            assertEquals("New Title", result.getDocumentInformation().getTitle());
            XMPMetadata xmp = XmpUtils.parse(result.getDocumentCatalog().getMetadata(), false);
            DublinCoreSchema dc = xmp.getDublinCoreSchema();
            assertEquals("New Title", dc.getTitle());
            assertEquals(List.of("New Author"), dc.getCreators());
            assertEquals("New Subject", dc.getDescription());
            assertEquals("new,keywords", xmp.getAdobePDFSchema().getKeywords());
            assertEquals("New Producer", xmp.getAdobePDFSchema().getProducer());
        }
    }

    @Test
    void metadataClearsTheXmpValuesTheRequestOmits() throws Exception {
        PDDocument source = new PDDocument();
        source.addPage(new PDPage());
        attachXmp(source, "Old Title", "Old Author", "Old Subject", "old,keywords");

        MetadataRequest request = new MetadataRequest();
        request.setFileInput(mockFile);
        request.setTitle("New Title");
        request.setAllRequestParams(new HashMap<>());

        try (PDDocument result = writeMetadata(source, request)) {
            String packet = xmpPacket(result);
            assertTrue(packet.contains("New Title"));
            assertFalse(packet.contains("Old Title"));
            assertFalse(packet.contains("Old Author"));
            assertFalse(packet.contains("Old Subject"));
            assertFalse(packet.contains("old,keywords"));
        }
    }

    @Test
    void keepOmittedLeavesTheXmpValuesOfFieldsTheRequestOmits() throws Exception {
        PDDocument source = new PDDocument();
        source.addPage(new PDPage());
        source.getDocumentInformation().setTitle("Info Title");
        source.getDocumentInformation().setSubject("Info Subject");
        attachXmp(source, "Xmp Only Title", "Xmp Only Author", "Xmp Only Subject", "xmp,keywords");

        MetadataRequest request = new MetadataRequest();
        request.setFileInput(mockFile);
        request.setKeepOmitted(true);
        request.setAuthor("New Author");
        request.setAllRequestParams(new HashMap<>());

        try (PDDocument result = writeMetadata(source, request)) {
            XMPMetadata xmp = XmpUtils.parse(result.getDocumentCatalog().getMetadata(), false);
            DublinCoreSchema dc = xmp.getDublinCoreSchema();
            assertEquals("Xmp Only Title", dc.getTitle());
            assertEquals(List.of("New Author"), dc.getCreators());
            assertEquals("Xmp Only Subject", dc.getDescription());
            assertEquals("xmp,keywords", xmp.getAdobePDFSchema().getKeywords());
        }
    }

    @Test
    void metadataLeavesADocumentWithoutAnXmpPacketAlone() throws Exception {
        PDDocument source = new PDDocument();
        source.addPage(new PDPage());

        MetadataRequest request = new MetadataRequest();
        request.setFileInput(mockFile);
        request.setTitle("New Title");
        request.setAllRequestParams(new HashMap<>());

        try (PDDocument result = writeMetadata(source, request)) {
            assertEquals("New Title", result.getDocumentInformation().getTitle());
            assertNull(result.getDocumentCatalog().getMetadata());
        }
    }

    @Test
    void deleteAllAlsoRemovesTheXmpPacket() throws Exception {
        PDDocument source = new PDDocument();
        source.addPage(new PDPage());
        attachXmp(source, "Old Title", "Old Author", "Old Subject", "old,keywords");

        MetadataRequest request = new MetadataRequest();
        request.setFileInput(mockFile);
        request.setDeleteAll(true);
        request.setAllRequestParams(new HashMap<>());

        try (PDDocument result = writeMetadata(source, request)) {
            assertNull(result.getDocumentCatalog().getMetadata());
        }
    }

    @Test
    void leavesAPacketWithAnUnmanagedSchemaAlone() throws Exception {
        PDDocument source = new PDDocument();
        source.addPage(new PDPage());
        attachRawXmp(
                source,
                """
                <?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
                <x:xmpmeta xmlns:x="adobe:ns:meta/">
                 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
                  <rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/"
                      xmlns:custom="http://example.com/custom/1.0/">
                   <dc:title><rdf:Alt><rdf:li xml:lang="x-default">Custom Title</rdf:li></rdf:Alt></dc:title>
                   <custom:items><rdf:Seq><rdf:li>A</rdf:li><rdf:li>B</rdf:li></rdf:Seq></custom:items>
                  </rdf:Description>
                 </rdf:RDF>
                </x:xmpmeta>
                <?xpacket end="w"?>
                """);

        String original = xmpPacket(source);

        MetadataRequest request = new MetadataRequest();
        request.setFileInput(mockFile);
        request.setTitle("New Title");
        request.setAllRequestParams(new HashMap<>());

        try (PDDocument result = writeMetadata(source, request)) {
            assertEquals(original, xmpPacket(result));
            String packet = xmpPacket(result);
            assertTrue(packet.contains("custom:items"));
            assertTrue(packet.contains("Custom Title"));
            assertEquals("New Title", result.getDocumentInformation().getTitle());
        }
    }

    @Test
    void leavesAPacketWithAnUnmanagedAttributeNamespaceAlone() throws Exception {
        PDDocument source = new PDDocument();
        source.addPage(new PDPage());
        attachRawXmp(
                source,
                """
                <?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
                <x:xmpmeta xmlns:x="adobe:ns:meta/">
                 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
                  <rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/"
                      xmlns:custom="http://example.com/custom/1.0/" custom:note="Other">
                   <dc:title><rdf:Alt><rdf:li xml:lang="x-default">Custom Title</rdf:li></rdf:Alt></dc:title>
                  </rdf:Description>
                 </rdf:RDF>
                </x:xmpmeta>
                <?xpacket end="w"?>
                """);

        String original = xmpPacket(source);

        MetadataRequest request = new MetadataRequest();
        request.setFileInput(mockFile);
        request.setTitle("New Title");
        request.setAllRequestParams(new HashMap<>());

        try (PDDocument result = writeMetadata(source, request)) {
            assertEquals(original, xmpPacket(result));
            String packet = xmpPacket(result);
            assertTrue(packet.contains("custom:note=\"Other\""));
            assertTrue(packet.contains("Custom Title"));
        }
    }

    @Test
    void leavesThePacketAloneWhenAValueIsNotRepresentableInXml() throws Exception {
        PDDocument source = new PDDocument();
        source.addPage(new PDPage());
        attachXmp(source, "Old Title", "Old Author", "Old Subject", "old,keywords");
        String original = xmpPacket(source);

        MetadataRequest request = new MetadataRequest();
        request.setFileInput(mockFile);
        request.setTitle("a\u0001b");
        request.setAllRequestParams(new HashMap<>());

        try (PDDocument result = writeMetadata(source, request)) {
            assertEquals(original, xmpPacket(result));
            assertEquals("a\u0001b", result.getDocumentInformation().getTitle());
        }
    }

    @Test
    void addsAnAuthorToAPacketThatHasNoCreator() throws Exception {
        PDDocument source = new PDDocument();
        source.addPage(new PDPage());
        attachRawXmp(
                source,
                """
                <?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
                <x:xmpmeta xmlns:x="adobe:ns:meta/">
                 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
                  <rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">
                   <dc:title><rdf:Alt><rdf:li xml:lang="x-default">Old Title</rdf:li></rdf:Alt></dc:title>
                  </rdf:Description>
                 </rdf:RDF>
                </x:xmpmeta>
                <?xpacket end="w"?>
                """);

        MetadataRequest request = new MetadataRequest();
        request.setFileInput(mockFile);
        request.setAuthor("New Author");
        request.setAllRequestParams(new HashMap<>());

        try (PDDocument result = writeMetadata(source, request)) {
            XMPMetadata xmp = XmpUtils.parse(result.getDocumentCatalog().getMetadata(), false);
            assertEquals(List.of("New Author"), xmp.getDublinCoreSchema().getCreators());
        }
    }

    @Test
    void replacesEveryTitleAlternative() throws Exception {
        PDDocument source = new PDDocument();
        source.addPage(new PDPage());
        attachRawXmp(
                source,
                """
                <?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
                <x:xmpmeta xmlns:x="adobe:ns:meta/">
                 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
                  <rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">
                   <dc:title><rdf:Alt>
                    <rdf:li xml:lang="x-default">Old Title</rdf:li>
                    <rdf:li xml:lang="ar">عنوان قديم</rdf:li>
                   </rdf:Alt></dc:title>
                  </rdf:Description>
                 </rdf:RDF>
                </x:xmpmeta>
                <?xpacket end="w"?>
                """);

        MetadataRequest request = new MetadataRequest();
        request.setFileInput(mockFile);
        request.setTitle("New Title");
        request.setAllRequestParams(new HashMap<>());

        try (PDDocument result = writeMetadata(source, request)) {
            String packet = xmpPacket(result);
            assertTrue(packet.contains("New Title"));
            assertFalse(packet.contains("Old Title"));
            assertFalse(packet.contains("عنوان قديم"));
        }
    }

    private static void attachRawXmp(PDDocument document, String xml) throws IOException {
        PDMetadata pdMetadata = new PDMetadata(document);
        pdMetadata.importXMPMetadata(xml.getBytes(StandardCharsets.UTF_8));
        document.getDocumentCatalog().setMetadata(pdMetadata);
    }

    private static String xmpPacket(PDDocument document) throws IOException {
        try (InputStream in = document.getDocumentCatalog().getMetadata().createInputStream()) {
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    private static void attachXmp(
            PDDocument document, String title, String author, String subject, String keywords)
            throws Exception {
        XMPMetadata xmp = XMPMetadata.createXMPMetadata();
        DublinCoreSchema dc = xmp.createAndAddDublinCoreSchema();
        dc.setTitle(title);
        dc.addCreator(author);
        dc.setDescription(subject);
        AdobePDFSchema pdf = xmp.createAndAddAdobePDFSchema();
        pdf.setKeywords(keywords);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        new XmpSerializer().serialize(xmp, out, true);
        PDMetadata pdMetadata = new PDMetadata(document);
        pdMetadata.importXMPMetadata(out.toByteArray());
        document.getDocumentCatalog().setMetadata(pdMetadata);
    }
}
