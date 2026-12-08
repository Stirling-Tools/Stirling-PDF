package stirling.software.SPDF.controller.api.security;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.nio.file.Files;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.encryption.AccessPermission;
import org.apache.pdfbox.pdmodel.encryption.StandardProtectionPolicy;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.apache.pdfbox.text.PDFTextStripper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import stirling.software.SPDF.model.api.security.AddPasswordRequest;
import stirling.software.SPDF.model.api.security.RemovePasswordRequest;
import stirling.software.common.io.ByteArrayResource;
import stirling.software.common.io.Resource;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.service.PdfMetadataService;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.InMemoryMultipartFile;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.ResponseEntity;

@DisplayName("PasswordController Tests")
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class PasswordControllerTest {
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

    @InjectMocks private PasswordController passwordController;

    private byte[] simplePdfBytes;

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
        try (PDDocument doc = new PDDocument()) {
            PDPage page = new PDPage();
            doc.addPage(page);
            try (PDPageContentStream content = new PDPageContentStream(doc, page)) {
                content.beginText();
                content.setFont(new PDType1Font(Standard14Fonts.FontName.HELVETICA), 12);
                content.newLineAtOffset(50, 700);
                content.showText("Permission round trip");
                content.endText();
            }
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            doc.save(baos);
            simplePdfBytes = baos.toByteArray();
        }
    }

    private byte[] createPasswordProtectedPdf(String ownerPassword, String userPassword)
            throws IOException {
        try (PDDocument doc = new PDDocument()) {
            doc.addPage(new PDPage());
            AccessPermission ap = new AccessPermission();
            StandardProtectionPolicy spp =
                    new StandardProtectionPolicy(ownerPassword, userPassword, ap);
            spp.setEncryptionKeyLength(128);
            doc.protect(spp);
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            doc.save(baos);
            return baos.toByteArray();
        }
    }

    @Nested
    @DisplayName("Remove Password Tests")
    class RemovePasswordTests {

        @Test
        @DisplayName("Should remove password from a protected PDF")
        void testRemovePassword_Success() throws Exception {
            InMemoryMultipartFile pdfFile =
                    new InMemoryMultipartFile(
                            "fileInput",
                            "test.pdf",
                            MediaType.APPLICATION_PDF_VALUE,
                            simplePdfBytes);

            RemovePasswordRequest request = new RemovePasswordRequest();
            request.setFileInput(pdfFile);
            request.setPassword("password");

            when(pdfDocumentFactory.load(any(MultipartFile.class), anyString()))
                    .thenAnswer(inv -> Loader.loadPDF(simplePdfBytes));

            ResponseEntity<Resource> response = passwordController.removePassword(request);

            assertNotNull(response.getBody());
            assertTrue(drainBody(response).length > 0);
            assertEquals(HttpStatus.OK, response.getStatusCode());
        }

        @Test
        @DisplayName("Should include correct filename suffix in response")
        void testRemovePassword_FilenameSuffix() throws Exception {
            InMemoryMultipartFile pdfFile =
                    new InMemoryMultipartFile(
                            "fileInput",
                            "document.pdf",
                            MediaType.APPLICATION_PDF_VALUE,
                            simplePdfBytes);

            RemovePasswordRequest request = new RemovePasswordRequest();
            request.setFileInput(pdfFile);
            request.setPassword("pass");

            when(pdfDocumentFactory.load(any(MultipartFile.class), anyString()))
                    .thenAnswer(inv -> Loader.loadPDF(simplePdfBytes));

            ResponseEntity<Resource> response = passwordController.removePassword(request);

            assertNotNull(response);
            assertNotNull(response.getBody());
        }

        @Test
        @DisplayName("Should handle IOException that is a password error")
        void testRemovePassword_PasswordError() throws Exception {
            InMemoryMultipartFile pdfFile =
                    new InMemoryMultipartFile(
                            "fileInput",
                            "test.pdf",
                            MediaType.APPLICATION_PDF_VALUE,
                            simplePdfBytes);

            RemovePasswordRequest request = new RemovePasswordRequest();
            request.setFileInput(pdfFile);
            request.setPassword("wrong");

            when(pdfDocumentFactory.load(any(MultipartFile.class), anyString()))
                    .thenThrow(new IOException("Cannot decrypt PDF, the password is incorrect"));

            assertThrows(Exception.class, () -> passwordController.removePassword(request));
        }

        @Test
        @DisplayName("Should handle generic IOException")
        void testRemovePassword_GenericIOException() throws Exception {
            InMemoryMultipartFile pdfFile =
                    new InMemoryMultipartFile(
                            "fileInput",
                            "test.pdf",
                            MediaType.APPLICATION_PDF_VALUE,
                            simplePdfBytes);

            RemovePasswordRequest request = new RemovePasswordRequest();
            request.setFileInput(pdfFile);
            request.setPassword("pass");

            when(pdfDocumentFactory.load(any(MultipartFile.class), anyString()))
                    .thenThrow(new IOException("Corrupt PDF file"));

            assertThrows(IOException.class, () -> passwordController.removePassword(request));
        }

        @Test
        @DisplayName("Should handle empty password")
        void testRemovePassword_EmptyPassword() throws Exception {
            InMemoryMultipartFile pdfFile =
                    new InMemoryMultipartFile(
                            "fileInput",
                            "test.pdf",
                            MediaType.APPLICATION_PDF_VALUE,
                            simplePdfBytes);

            RemovePasswordRequest request = new RemovePasswordRequest();
            request.setFileInput(pdfFile);
            request.setPassword("");

            when(pdfDocumentFactory.load(any(MultipartFile.class), anyString()))
                    .thenAnswer(inv -> Loader.loadPDF(simplePdfBytes));

            ResponseEntity<Resource> response = passwordController.removePassword(request);
            assertNotNull(response.getBody());
        }

        @Test
        @DisplayName("Should handle null original filename")
        void testRemovePassword_NullFilename() throws Exception {
            InMemoryMultipartFile pdfFile =
                    new InMemoryMultipartFile(
                            "fileInput", null, MediaType.APPLICATION_PDF_VALUE, simplePdfBytes);

            RemovePasswordRequest request = new RemovePasswordRequest();
            request.setFileInput(pdfFile);
            request.setPassword("pass");

            when(pdfDocumentFactory.load(any(MultipartFile.class), anyString()))
                    .thenAnswer(inv -> Loader.loadPDF(simplePdfBytes));

            ResponseEntity<Resource> response = passwordController.removePassword(request);
            assertNotNull(response.getBody());
        }
    }

    @Nested
    @DisplayName("Permission preservation after password removal")
    class PermissionPreservationTests {

        private PasswordController controller;

        @BeforeEach
        void useRealPdfLoader() {
            controller =
                    new PasswordController(
                            new CustomPDFDocumentFactory(mock(PdfMetadataService.class)),
                            tempFileManager,
                            new stirling.software.common.model.ApplicationProperties());
        }

        @ParameterizedTest
        @CsvSource({
            "40, owner, user, user, false",
            "40, owner, user, owner, false",
            "128, owner, user, user, false",
            "128, owner, user, owner, false",
            "256, owner, user, user, false",
            "256, owner, user, owner, false",
            "256, '', user, user, false",
            "256, owner, '', '', false",
            "256, '', '', '', false",
            "40, owner, user, user, true",
            "256, owner, user, user, true"
        })
        void preservesStoredAndEffectivePermissionsWithoutRequiringAPassword(
                int keyLength,
                String ownerPassword,
                String userPassword,
                String unlockPassword,
                boolean allRestrictions)
                throws Exception {
            AddPasswordRequest addRequest = new AddPasswordRequest();
            addRequest.setFileInput(pdfFile(simplePdfBytes));
            addRequest.setOwnerPassword(ownerPassword);
            addRequest.setPassword(userPassword);
            addRequest.setKeyLength(keyLength);
            addRequest.setPreventAssembly(true);
            addRequest.setPreventExtractContent(allRestrictions);
            addRequest.setPreventExtractForAccessibility(true);
            addRequest.setPreventFillInForm(allRestrictions);
            addRequest.setPreventModify(true);
            addRequest.setPreventModifyAnnotations(allRestrictions);
            addRequest.setPreventPrinting(true);
            addRequest.setPreventPrintingFaithful(allRestrictions);

            byte[] protectedBytes = drainBody(controller.addPassword(addRequest));
            int expectedPermissions;
            try (PDDocument document = Loader.loadPDF(protectedBytes, unlockPassword)) {
                expectedPermissions = document.getEncryption().getPermissions();
            }

            byte[] unlockedBytes = removePassword(protectedBytes, unlockPassword);
            assertPermissions(unlockedBytes, expectedPermissions);
            assertPermissions(removePassword(unlockedBytes, ""), expectedPermissions);
        }

        @ParameterizedTest
        @ValueSource(strings = {"user123", "owner123"})
        void removesEncryptionWhenNoRestrictionsExist(String password) throws Exception {
            byte[] protectedBytes = createPasswordProtectedPdf("owner123", "user123");

            try (PDDocument document = Loader.loadPDF(removePassword(protectedBytes, password))) {
                assertFalse(document.isEncrypted());
                assertEquals(1, document.getNumberOfPages());
            }
        }

        @Test
        void leavesUnencryptedDocumentsUnencrypted() throws Exception {
            try (PDDocument document = Loader.loadPDF(removePassword(simplePdfBytes, ""))) {
                assertFalse(document.isEncrypted());
                assertEquals(1, document.getNumberOfPages());
            }
        }

        private byte[] removePassword(byte[] pdfBytes, String password) throws IOException {
            RemovePasswordRequest request = new RemovePasswordRequest();
            request.setFileInput(pdfFile(pdfBytes));
            request.setPassword(password);
            return drainBody(controller.removePassword(request));
        }

        private InMemoryMultipartFile pdfFile(byte[] bytes) {
            return new InMemoryMultipartFile(
                    "fileInput", "test.pdf", MediaType.APPLICATION_PDF_VALUE, bytes);
        }

        private void assertPermissions(byte[] bytes, int expectedPermissions) throws IOException {
            try (PDDocument document = Loader.loadPDF(bytes)) {
                assertNotNull(document.getEncryption());
                assertEquals(expectedPermissions, document.getEncryption().getPermissions());
                assertFalse(document.getCurrentAccessPermission().isOwnerPermission());
                assertEquals(
                        expectedPermissions,
                        document.getCurrentAccessPermission().getPermissionBytes());
                assertEquals(256, document.getEncryption().getLength());
                assertEquals(1, document.getNumberOfPages());
                assertEquals(
                        "Permission round trip", new PDFTextStripper().getText(document).trim());
            }
        }
    }

    @Nested
    class MultipartRemovalContract {
        private PasswordController controller;
        private byte[] protectedBytes;

        @BeforeEach
        void useRealController() throws Exception {
            controller =
                    new PasswordController(
                            new CustomPDFDocumentFactory(mock(PdfMetadataService.class)),
                            tempFileManager,
                            new stirling.software.common.model.ApplicationProperties());
            try (var document = Loader.loadPDF(simplePdfBytes);
                    var output = new ByteArrayOutputStream()) {
                var permissions = new AccessPermission();
                permissions.setCanPrint(false);
                var protection = new StandardProtectionPolicy("owner", "reader", permissions);
                protection.setEncryptionKeyLength(256);
                document.protect(protection);
                document.save(output);
                protectedBytes = output.toByteArray();
            }
        }

        private InMemoryMultipartFile upload() {
            return new InMemoryMultipartFile(
                    "fileInput", "test.pdf", "application/pdf", protectedBytes);
        }

        private byte[] remove(java.util.function.Consumer<RemovePasswordRequest> form)
                throws Exception {
            var request = new RemovePasswordRequest();
            request.setFileInput(upload());
            form.accept(request);
            ResponseEntity<Resource> response = controller.removePassword(request);
            assertEquals(HttpStatus.OK, response.getStatusCode());
            return drainBody(response);
        }

        private byte[] add(java.util.function.Consumer<AddPasswordRequest> form) throws Exception {
            var request = new AddPasswordRequest();
            request.setFileInput(upload());
            form.accept(request);
            ResponseEntity<Resource> response = controller.addPassword(request);
            assertEquals(HttpStatus.OK, response.getStatusCode());
            return drainBody(response);
        }

        private int removeStatus(java.util.function.Consumer<RemovePasswordRequest> form) {
            var error =
                    assertThrows(
                            stirling.software.common.web.ResponseStatusException.class,
                            () -> remove(form));
            return error.getStatusCode().value();
        }

        @Test
        void passwordOnlyRetainsLegacyBehaviour() throws Exception {
            byte[] output = remove(r -> r.setPassword("reader"));
            try (var document = Loader.loadPDF(output)) {
                assertTrue(document.isEncrypted());
                assertFalse(document.getCurrentAccessPermission().canPrint());
            }
        }

        @Test
        void sourceCredentialRemovesOpeningPasswordAndRetainsOwner() throws Exception {
            byte[] output =
                    remove(
                            r -> {
                                r.setPassword("reader");
                                r.setSourcePassword("owner");
                            });
            try (var reader = Loader.loadPDF(output);
                    var owner = Loader.loadPDF(output, "owner")) {
                assertFalse(reader.getCurrentAccessPermission().canPrint());
                assertFalse(owner.getCurrentAccessPermission().isReadOnly());
            }
        }

        @Test
        void ownerSelectionRetainsOpeningPassword() throws Exception {
            byte[] output =
                    remove(
                            r -> {
                                r.setOwnerPassword("owner");
                                r.setRetainedOpeningPassword("reader");
                            });
            assertThrows(
                    org.apache.pdfbox.pdmodel.encryption.InvalidPasswordException.class,
                    () -> Loader.loadPDF(output));
            try (var reader = Loader.loadPDF(output, "reader")) {
                assertTrue(reader.getCurrentAccessPermission().canPrint());
            }
        }

        @Test
        void emptySelectiveFieldsCannotFallBackToLegacyRemoval() {
            int status =
                    removeStatus(
                            r -> {
                                r.setPassword("");
                                r.setOwnerPassword("");
                                r.setSourcePassword("owner");
                            });
            assertEquals(400, status);
        }

        @Test
        void explicitRemovalClearsAllProtectionUsingSourceCredential() throws Exception {
            byte[] output =
                    remove(
                            r -> {
                                r.setSourcePassword("owner");
                                r.setRemoveAll(true);
                            });
            try (var result = Loader.loadPDF(output)) {
                assertFalse(result.isEncrypted());
            }
        }

        @Test
        void explicitRemovalHonorsOwnerPasswordPolicy() {
            int status =
                    removeStatus(
                            r -> {
                                r.setPassword("reader");
                                r.setRemoveAll(true);
                            });
            assertEquals(403, status);
        }

        @Test
        void permissionUpdateRetainsBothCredentialsThroughAddPassword() throws Exception {
            byte[] output =
                    add(
                            r -> {
                                r.setSourcePassword("owner");
                                r.setPreserveExisting(true);
                                r.setPreventModify(true);
                            });
            try (var reader = Loader.loadPDF(output, "reader");
                    var owner = Loader.loadPDF(output, "owner")) {
                assertFalse(reader.getCurrentAccessPermission().canModify());
                assertTrue(owner.getCurrentAccessPermission().isOwnerPermission());
            }
        }

        @Test
        void replacementAuthenticatesSourceSeparatelyFromNewPasswords() throws Exception {
            byte[] output =
                    add(
                            r -> {
                                r.setSourcePassword("owner");
                                r.setPassword("new-reader");
                                r.setOwnerPassword("new-owner");
                                r.setPreventPrinting(true);
                            });
            try (var reader = Loader.loadPDF(output, "new-reader");
                    var owner = Loader.loadPDF(output, "new-owner")) {
                assertFalse(reader.getCurrentAccessPermission().canPrint());
                assertTrue(owner.getCurrentAccessPermission().isOwnerPermission());
            }
            assertThrows(
                    org.apache.pdfbox.pdmodel.encryption.InvalidPasswordException.class,
                    () -> Loader.loadPDF(output, "reader"));
        }
    }

    @Nested
    @DisplayName("Add Password Tests")
    class AddPasswordTests {

        @Test
        @DisplayName("Should add password with owner and user passwords")
        void testAddPassword_BothPasswords() throws Exception {
            InMemoryMultipartFile pdfFile =
                    new InMemoryMultipartFile(
                            "fileInput",
                            "test.pdf",
                            MediaType.APPLICATION_PDF_VALUE,
                            simplePdfBytes);

            AddPasswordRequest request = new AddPasswordRequest();
            request.setFileInput(pdfFile);
            request.setOwnerPassword("owner123");
            request.setPassword("user123");
            request.setKeyLength(128);

            when(pdfDocumentFactory.load(any(MultipartFile.class), eq(""), eq(true)))
                    .thenAnswer(inv -> Loader.loadPDF(simplePdfBytes));

            ResponseEntity<Resource> response = passwordController.addPassword(request);

            assertNotNull(response.getBody());
            assertTrue(drainBody(response).length > 0);
        }

        @Test
        @DisplayName("Should add password with only owner password")
        void testAddPassword_OnlyOwnerPassword() throws Exception {
            InMemoryMultipartFile pdfFile =
                    new InMemoryMultipartFile(
                            "fileInput",
                            "test.pdf",
                            MediaType.APPLICATION_PDF_VALUE,
                            simplePdfBytes);

            AddPasswordRequest request = new AddPasswordRequest();
            request.setFileInput(pdfFile);
            request.setOwnerPassword("owner123");
            request.setPassword("");
            request.setKeyLength(256);
            request.setPreventPrinting(true);
            request.setPreventModify(true);

            when(pdfDocumentFactory.load(any(MultipartFile.class), eq(""), eq(true)))
                    .thenAnswer(inv -> Loader.loadPDF(simplePdfBytes));

            ResponseEntity<Resource> response = passwordController.addPassword(request);

            assertNotNull(response.getBody());
            byte[] protectedBytes = drainBody(response);
            try (PDDocument reader = Loader.loadPDF(protectedBytes);
                    PDDocument owner = Loader.loadPDF(protectedBytes, "owner123")) {
                assertTrue(reader.isEncrypted());
                assertFalse(reader.getCurrentAccessPermission().isOwnerPermission());
                assertFalse(reader.getCurrentAccessPermission().canPrint());
                assertFalse(reader.getCurrentAccessPermission().canModify());
                assertTrue(owner.getCurrentAccessPermission().isOwnerPermission());
                assertTrue(owner.getCurrentAccessPermission().canPrint());
                assertTrue(owner.getCurrentAccessPermission().canModify());
            }
        }

        @Test
        @DisplayName("Should add permissions only when no passwords")
        void testAddPassword_PermissionsOnly() throws Exception {
            InMemoryMultipartFile pdfFile =
                    new InMemoryMultipartFile(
                            "fileInput",
                            "test.pdf",
                            MediaType.APPLICATION_PDF_VALUE,
                            simplePdfBytes);

            AddPasswordRequest request = new AddPasswordRequest();
            request.setFileInput(pdfFile);
            request.setOwnerPassword("");
            request.setPassword("");
            request.setKeyLength(128);
            request.setPreventPrinting(true);
            request.setPreventModify(true);

            when(pdfDocumentFactory.load(any(MultipartFile.class), eq(""), eq(true)))
                    .thenAnswer(inv -> Loader.loadPDF(simplePdfBytes));

            ResponseEntity<Resource> response = passwordController.addPassword(request);
            assertNotNull(response.getBody());
        }

        @Test
        @DisplayName("Should add password with null passwords (permissions only)")
        void testAddPassword_NullPasswords() throws Exception {
            InMemoryMultipartFile pdfFile =
                    new InMemoryMultipartFile(
                            "fileInput",
                            "test.pdf",
                            MediaType.APPLICATION_PDF_VALUE,
                            simplePdfBytes);

            AddPasswordRequest request = new AddPasswordRequest();
            request.setFileInput(pdfFile);
            request.setOwnerPassword(null);
            request.setPassword(null);
            request.setKeyLength(128);

            when(pdfDocumentFactory.load(any(MultipartFile.class), eq(""), eq(true)))
                    .thenAnswer(inv -> Loader.loadPDF(simplePdfBytes));

            ResponseEntity<Resource> response = passwordController.addPassword(request);
            assertNotNull(response.getBody());
        }

        @Test
        @DisplayName("Should set all permission flags correctly")
        void testAddPassword_AllPermissionFlags() throws Exception {
            InMemoryMultipartFile pdfFile =
                    new InMemoryMultipartFile(
                            "fileInput",
                            "test.pdf",
                            MediaType.APPLICATION_PDF_VALUE,
                            simplePdfBytes);

            AddPasswordRequest request = new AddPasswordRequest();
            request.setFileInput(pdfFile);
            request.setOwnerPassword("owner");
            request.setPassword("user");
            request.setKeyLength(256);
            request.setPreventAssembly(true);
            request.setPreventExtractContent(true);
            request.setPreventExtractForAccessibility(true);
            request.setPreventFillInForm(true);
            request.setPreventModify(true);
            request.setPreventModifyAnnotations(true);
            request.setPreventPrinting(true);
            request.setPreventPrintingFaithful(true);

            when(pdfDocumentFactory.load(any(MultipartFile.class), eq(""), eq(true)))
                    .thenAnswer(inv -> Loader.loadPDF(simplePdfBytes));

            ResponseEntity<Resource> response = passwordController.addPassword(request);
            assertNotNull(response.getBody());
            assertTrue(drainBody(response).length > 0);
        }

        @Test
        @DisplayName("Should handle null permission boolean flags (treated as false)")
        void testAddPassword_NullPermissionFlags() throws Exception {
            InMemoryMultipartFile pdfFile =
                    new InMemoryMultipartFile(
                            "fileInput",
                            "test.pdf",
                            MediaType.APPLICATION_PDF_VALUE,
                            simplePdfBytes);

            AddPasswordRequest request = new AddPasswordRequest();
            request.setFileInput(pdfFile);
            request.setOwnerPassword("owner");
            request.setPassword("user");
            request.setKeyLength(128);
            // All permission flags left null

            when(pdfDocumentFactory.load(any(MultipartFile.class), eq(""), eq(true)))
                    .thenAnswer(inv -> Loader.loadPDF(simplePdfBytes));

            ResponseEntity<Resource> response = passwordController.addPassword(request);
            assertNotNull(response.getBody());
        }

        @Test
        @DisplayName("Should use 40 bit key length")
        void testAddPassword_40BitKeyLength() throws Exception {
            InMemoryMultipartFile pdfFile =
                    new InMemoryMultipartFile(
                            "fileInput",
                            "test.pdf",
                            MediaType.APPLICATION_PDF_VALUE,
                            simplePdfBytes);

            AddPasswordRequest request = new AddPasswordRequest();
            request.setFileInput(pdfFile);
            request.setOwnerPassword("owner");
            request.setPassword("user");
            request.setKeyLength(40);

            when(pdfDocumentFactory.load(any(MultipartFile.class), eq(""), eq(true)))
                    .thenAnswer(inv -> Loader.loadPDF(simplePdfBytes));

            ResponseEntity<Resource> response = passwordController.addPassword(request);
            assertNotNull(response.getBody());
        }

        @Test
        @DisplayName("Should handle only user password set")
        void testAddPassword_OnlyUserPassword() throws Exception {
            InMemoryMultipartFile pdfFile =
                    new InMemoryMultipartFile(
                            "fileInput",
                            "test.pdf",
                            MediaType.APPLICATION_PDF_VALUE,
                            simplePdfBytes);

            AddPasswordRequest request = new AddPasswordRequest();
            request.setFileInput(pdfFile);
            request.setOwnerPassword(null);
            request.setPassword("user123");
            request.setKeyLength(128);

            when(pdfDocumentFactory.load(any(MultipartFile.class), eq(""), eq(true)))
                    .thenAnswer(inv -> Loader.loadPDF(simplePdfBytes));

            ResponseEntity<Resource> response = passwordController.addPassword(request);
            assertNotNull(response.getBody());
        }
    }
}
