package stirling.software.proprietary.accountlink;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDateTime;
import java.util.concurrent.atomic.AtomicReference;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.jboss.resteasy.reactive.multipart.FileUpload;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

import jakarta.enterprise.event.Event;
import jakarta.inject.Inject;
import jakarta.transaction.Transactional;
import jakarta.ws.rs.container.ContainerRequestContext;
import jakarta.ws.rs.container.ContainerResponseContext;
import jakarta.ws.rs.container.ResourceInfo;
import jakarta.ws.rs.core.MultivaluedHashMap;
import jakarta.ws.rs.core.Response;
import jakarta.ws.rs.core.UriInfo;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.service.InternalApiClient;
import stirling.software.common.service.PdfMetadataService;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.TempFileRegistry;
import stirling.software.common.web.InMemoryMultipartFile;
import stirling.software.common.web.ResponseEntity;
import stirling.software.common.web.mvc.HandlerInterceptorBridge;
import stirling.software.common.web.mvc.WebMvcConfigurer;
import stirling.software.proprietary.billing.BillingCategory;
import stirling.software.proprietary.billing.UnitCalcPolicy;
import stirling.software.proprietary.controller.api.converters.ConvertPdfToPdfUa;
import stirling.software.proprietary.model.api.converters.PdfToPdfUaRequest;
import stirling.software.proprietary.security.configuration.ee.DynamicLicenseService;
import stirling.software.proprietary.security.configuration.ee.KeygenLicenseVerifier.License;
import stirling.software.proprietary.security.configuration.ee.LicenseKeyChecker;
import stirling.software.proprietary.security.service.UserService;
import stirling.software.proprietary.service.UserLicenseSettingsService;
import stirling.software.proprietary.service.ua.FontEmbeddingService;
import stirling.software.proprietary.service.ua.PdfUaConversionService;
import stirling.software.proprietary.service.ua.PdfUaValidationService;
import stirling.software.proprietary.testsupport.ReflectionTestUtils;
import stirling.software.proprietary.testsupport.forkb.Instances;
import stirling.software.proprietary.testsupport.jpa.JpaTest;
import stirling.software.proprietary.testsupport.web.MockHttpServletResponse;
import stirling.software.proprietary.testsupport.web.MockMultipartHttpServletRequest;

/**
 * PDF/UA conversion and H2 persistence through the real interceptor bridge, gate and meter; only
 * the licence checker and SaaS client are mocked, and requests carry the automation marker.
 */
@JpaTest
// Each call commits on its own, as separate requests do; one test-wide transaction would not.
@Transactional(Transactional.TxType.NOT_SUPPORTED)
class EnterpriseProcessingHttpIntegrationTest {

    private static final long SPENT_GRANT = new AccountLinkProperties().getFreeTierUnits();
    private static final int PAGES = 26;
    private static final long PDF_UNITS = 2;
    private static final String PATH = "/api/v1/convert/pdf/ua";

    @Inject private FreeTierUsageCounterRepository localCounters;
    @Inject private FreeTierPeriodRepository periods;
    @Inject private MeteredInputSignatureRepository signatures;
    @Inject private UsageCounterRepository cloudCounters;
    @Inject private AccountLinkSyncStateRepository syncState;
    @Inject private DeviceCredentialRepository credentialRows;

    private final LicenseKeyChecker licenseChecker = mock(LicenseKeyChecker.class);
    private final AccountLinkClient cloud = mock(AccountLinkClient.class);

    private DeviceCredentialStore credentials;
    private EntitlementCache entitlements;
    private FreeTierUsageService localUsage;
    private UsageSyncService sync;
    private ConvertPdfToPdfUa converter;
    private HandlerInterceptorBridge bridge;
    private Path uploads;

    /** Status and body as the client would read them. */
    private record Reply(int status, byte[] body) {}

    @BeforeEach
    void resetInstance() throws IOException {
        uploads = Files.createTempDirectory("enterprise-processing");
        AccountLinkProperties properties = new AccountLinkProperties();
        properties.setEnabled(true);
        properties.getMetering().setEnabled(true);
        ApplicationProperties app = new ApplicationProperties();

        credentials = new DeviceCredentialStore(credentialRows);
        entitlements = new EntitlementCache(credentials, cloud, properties);
        localUsage = new FreeTierUsageService(periods, localCounters, signatures, properties);
        UserLicenseSettingsService licenseSettings = mock(UserLicenseSettingsService.class);
        when(licenseSettings.hasLicenseKeyPaidTier()).thenReturn(true);
        @SuppressWarnings("unchecked")
        Event<Object> events = mock(Event.class);
        sync =
                new UsageSyncService(
                        cloudCounters,
                        syncState,
                        credentials,
                        cloud,
                        entitlements,
                        properties,
                        events,
                        Instances.of(mock(UserService.class)),
                        licenseSettings);
        InstanceEntitlementGate gate =
                new InstanceEntitlementGate(
                        properties,
                        credentials,
                        entitlements,
                        new LocalUsageService(cloudCounters, entitlements),
                        localUsage,
                        new DynamicLicenseService(licenseChecker));
        TempFileManager temps = new TempFileManager(new TempFileRegistry(), app);
        InstanceEntitlementInterceptor interceptor =
                new InstanceEntitlementInterceptor(
                        gate,
                        entitlements,
                        Instances.of(new UsageMeterService(cloudCounters, signatures, properties)),
                        localUsage,
                        temps);

        CustomPDFDocumentFactory pdfs =
                new CustomPDFDocumentFactory(new PdfMetadataService(app, "test", true, null));
        PdfUaValidationService validation = new PdfUaValidationService();
        validation.initialise();
        converter =
                new ConvertPdfToPdfUa(
                        new PdfUaConversionService(validation, new FontEmbeddingService(), pdfs),
                        temps);
        bridge = bridge(new AccountLinkWebMvcConfig(interceptor));

        reset(licenseChecker, cloud);
        credentials.clear();
        entitlements.invalidate();
        entitlements.current();
        localCounters.deleteAll();
        periods.deleteAll();
        signatures.deleteAll();
        cloudCounters.deleteAll();
        syncState.deleteAll();
        when(licenseChecker.premiumTier()).thenReturn(License.ENTERPRISE);
        localUsage.accrue(BillingCategory.AUTOMATION, SPENT_GRANT, null);
        assertThat(localUsage.balance().remainingUnits()).isZero();
    }

    @AfterEach
    void cleanUp() throws IOException {
        try (var files = Files.walk(uploads)) {
            files.sorted(java.util.Comparator.reverseOrder()).forEach(p -> p.toFile().delete());
        }
    }

    @Test
    void unlinkedEnterpriseProcessesRealPdfPastItsGrantAndPersistsUsage() throws Exception {
        Reply response = convert(pdf());

        assertConvertedPdf(response);
        assertLocalUsage(SPENT_GRANT + PDF_UNITS);
        assertThat(cloudCounters.count()).isZero();
        verifyNoInteractions(cloud);
    }

    @ParameterizedTest
    @EnumSource(
            value = EntitlementState.class,
            names = {"OVER_LIMIT", "REVOKED"})
    void linkedEnterpriseProcessesLocallyWithoutAddingPaygUsage(EntitlementState state)
            throws Exception {
        credentials.save("test-device", "test-secret", 42L);
        LocalDateTime period = LocalDateTime.now().withNano(0);
        InstanceEntitlement blocked =
                new InstanceEntitlement(
                        true,
                        0,
                        100,
                        100L,
                        state,
                        UnitCalcPolicy.DEFAULT,
                        period,
                        period.plusMonths(1),
                        null);
        when(cloud.fetchEntitlement("test-device", "test-secret")).thenReturn(blocked);
        entitlements.invalidate();
        assertThat(entitlements.current().orElseThrow().state()).isEqualTo(state);
        clearInvocations(cloud);

        assertConvertedPdf(convert(pdf()));

        assertLocalUsage(SPENT_GRANT + PDF_UNITS);
        assertThat(cloudCounters.count()).isZero();
        verifyNoInteractions(cloud);
        sync.syncNow();
        verify(cloud).reportUsage("test-device", "test-secret", 0L, null, 0L, 0L, 0L, 0);

        cloudCounters.saveAndFlush(new UsageCounter(period, "API", 7, period));
        when(cloud.reportUsage(
                        eq("test-device"),
                        eq("test-secret"),
                        anyLong(),
                        eq(period),
                        eq(7L),
                        eq(0L),
                        eq(0L),
                        eq(0)))
                .thenReturn(blocked);
        sync.syncNow();

        verify(cloud).reportUsage("test-device", "test-secret", 1L, period, 7L, 0L, 0L, 0);
        assertThat(cloudCounters.findByPeriodStart(period).getFirst().getLastSyncedUnits())
                .isEqualTo(7);
        assertLocalUsage(SPENT_GRANT + PDF_UNITS);
    }

    @ParameterizedTest
    @EnumSource(
            value = License.class,
            names = {"NORMAL", "SERVER"})
    void losingEnterpriseStatusRestoresCreditEnforcementWithoutRestart(License nextLicense)
            throws Exception {
        byte[] input = pdf();
        assertConvertedPdf(convert(input));
        assertLocalUsage(SPENT_GRANT + PDF_UNITS);

        when(licenseChecker.premiumTier()).thenReturn(nextLicense);
        Reply response = convert(input);

        assertThat(response.status()).isEqualTo(402);
        assertThat(new String(response.body(), StandardCharsets.UTF_8))
                .contains("ACCOUNT_LINK_REQUIRED", "FREE_TIER_EXHAUSTED");
        assertLocalUsage(SPENT_GRANT + PDF_UNITS);
        assertThat(cloudCounters.count()).isZero();
    }

    @Test
    void failedEnterpriseProcessingDoesNotAccrueUsage() throws Exception {
        Reply response = convert("not a PDF".getBytes(StandardCharsets.UTF_8));

        assertThat(response.status()).isBetween(400, 599).isNotEqualTo(402);
        assertLocalUsage(SPENT_GRANT);
        assertThat(cloudCounters.count()).isZero();
        verifyNoInteractions(cloud);
    }

    private void assertLocalUsage(long expected) {
        assertThat(localUsage.balance().usedUnits()).isEqualTo(expected);
        assertThat(localUsage.balance().usedByCategory()).containsEntry("AUTOMATION", expected);
        assertThat(localCounters.findAll())
                .singleElement()
                .satisfies(counter -> assertThat(counter.getCumulativeUnits()).isEqualTo(expected));
    }

    private static void assertConvertedPdf(Reply response) throws IOException {
        assertThat(response.status()).isEqualTo(200);
        try (PDDocument output = Loader.loadPDF(response.body())) {
            assertThat(output.getNumberOfPages()).isEqualTo(PAGES);
            assertThat(output.getDocumentCatalog().getLanguage()).isEqualTo("en-US");
            assertThat(output.getDocumentCatalog().getStructureTreeRoot()).isNotNull();
        }
    }

    /**
     * Main's bridge, fed the interceptor AccountLinkWebMvcConfig registers, matched to the
     * resource.
     */
    private static HandlerInterceptorBridge bridge(WebMvcConfigurer config) {
        HandlerInterceptorBridge bridge = new HandlerInterceptorBridge();
        ReflectionTestUtils.setField(bridge, "configurers", Instances.of(config));
        Method resource;
        try {
            resource = ConvertPdfToPdfUa.class.getMethod("pdfToPdfUa", PdfToPdfUaRequest.class);
        } catch (NoSuchMethodException e) {
            throw new IllegalStateException(e);
        }
        ResourceInfo info = mock(ResourceInfo.class);
        when(info.getResourceMethod()).thenReturn(resource);
        doAnswer(i -> ConvertPdfToPdfUa.class).when(info).getResourceClass();
        UriInfo uri = mock(UriInfo.class);
        when(uri.getPathParameters()).thenReturn(new MultivaluedHashMap<>());
        ReflectionTestUtils.setField(bridge, "resourceInfo", info);
        ReflectionTestUtils.setField(bridge, "uriInfo", uri);
        return bridge;
    }

    private Reply convert(byte[] pdf) throws Exception {
        MockMultipartHttpServletRequest request = new MockMultipartHttpServletRequest();
        request.setRequestURI(PATH);
        request.addHeader(InternalApiClient.AUTOMATION_HEADER, "true");
        request.addFile(
                new InMemoryMultipartFile("fileInput", "input.pdf", "application/pdf", pdf));
        MockHttpServletResponse response = new MockHttpServletResponse();
        ReflectionTestUtils.setField(bridge, "servletRequest", request);
        ReflectionTestUtils.setField(bridge, "servletResponse", response);

        PdfToPdfUaRequest form = new PdfToPdfUaRequest();
        form.setFileInput(upload(pdf));
        form.setEmbedFonts(false);
        form.setLanguage("en-US");

        AtomicReference<Response> aborted = new AtomicReference<>();
        ContainerRequestContext requestContext = mock(ContainerRequestContext.class);
        doAnswer(
                        i -> {
                            aborted.set(i.getArgument(0));
                            return null;
                        })
                .when(requestContext)
                .abortWith(org.mockito.ArgumentMatchers.any());
        AtomicReference<byte[]> body = new AtomicReference<>(new byte[0]);
        HandlerInterceptorBridge.dispatch(
                request,
                response,
                (req, res) -> {
                    bridge.filter(requestContext);
                    if (aborted.get() != null) {
                        response.setStatus(aborted.get().getStatus());
                        body.set(entityBytes(aborted.get().getEntity()));
                        return;
                    }
                    try {
                        ResponseEntity<?> out = converter.pdfToPdfUa(form);
                        response.setStatus(out.getStatusCodeValue());
                        body.set(resourceBytes(out.getBody()));
                    } catch (Exception e) {
                        // The exception mapper answers an error status rather than letting it
                        // escape.
                        response.setStatus(500);
                    }
                    bridge.filter(requestContext, mock(ContainerResponseContext.class));
                });
        return new Reply(response.getStatus(), body.get());
    }

    private static byte[] entityBytes(Object entity) {
        if (entity instanceof byte[] bytes) {
            return bytes;
        }
        return entity == null ? new byte[0] : entity.toString().getBytes(StandardCharsets.UTF_8);
    }

    private static byte[] resourceBytes(Object resource) throws IOException {
        if (resource instanceof stirling.software.common.io.Resource r) {
            try (InputStream in = r.getInputStream()) {
                return in.readAllBytes();
            }
        }
        return entityBytes(resource);
    }

    /** The multipart part as RESTEasy hands it over: a file on disk. */
    private FileUpload upload(byte[] bytes) throws IOException {
        Path file = Files.createTempFile(uploads, "upload", ".pdf");
        Files.write(file, bytes);
        FileUpload upload = mock(FileUpload.class);
        when(upload.name()).thenReturn("fileInput");
        when(upload.fileName()).thenReturn("input.pdf");
        when(upload.contentType()).thenReturn("application/pdf");
        when(upload.size()).thenReturn((long) bytes.length);
        when(upload.uploadedFile()).thenReturn(file);
        when(upload.filePath()).thenReturn(file);
        return upload;
    }

    private static byte[] pdf() throws IOException {
        try (PDDocument document = new PDDocument();
                ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            for (int i = 0; i < PAGES; i++) {
                document.addPage(new PDPage());
            }
            document.save(out);
            return out.toByteArray();
        }
    }
}
