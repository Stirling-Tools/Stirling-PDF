package stirling.software.SPDF.controller.api.security;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.math.BigInteger;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.Security;
import java.util.Calendar;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.interactive.digitalsignature.PDSignature;
import org.bouncycastle.asn1.ASN1ObjectIdentifier;
import org.bouncycastle.asn1.nist.NISTObjectIdentifiers;
import org.bouncycastle.jce.provider.BouncyCastleProvider;
import org.bouncycastle.tsp.TimeStampRequest;
import org.bouncycastle.tsp.TimeStampRequestGenerator;
import org.bouncycastle.tsp.TimeStampResponse;
import org.bouncycastle.tsp.TimeStampToken;
import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;

import jakarta.ws.rs.BeanParam;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.config.swagger.StandardPdfResponse;
import stirling.software.SPDF.model.api.security.TimestampPdfRequest;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.io.Resource;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.GeneralUtils;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.WebResponseUtils;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.ResponseEntity;

@Slf4j
@stirling.software.common.annotations.HttpEndpoint
@stirling.software.common.web.FormOrQueryParams
@Path("/api/v1/security")
@Tag(
        name = "Security",
        description =
                """
                Protect and clean PDFs: passwords, digital signatures, redaction, and sanitizing.
                These endpoints help you control who can open a file, what they can do with it, and remove sensitive content when needed.

                Typical uses:
                • Add or remove a password on a PDF
                • Redact personal or confidential information (manually or automatically)
                • Validate or remove digital signatures
                • Sanitize a PDF to strip scripts and embedded content
                """)
@RequiredArgsConstructor
public class TimestampController {

    static {
        Security.addProvider(new BouncyCastleProvider());
    }

    /** Built-in TSA presets with labels — single source of truth for backend + frontend. */
    public static final List<Map<String, String>> TSA_PRESETS =
            List.of(
                    Map.of("label", "DigiCert", "url", "http://timestamp.digicert.com"),
                    Map.of("label", "Sectigo", "url", "http://timestamp.sectigo.com"),
                    Map.of("label", "SSL.com", "url", "http://ts.ssl.com"),
                    Map.of("label", "FreeTSA", "url", "https://freetsa.org/tsr"),
                    Map.of("label", "MeSign", "url", "http://tsa.mesign.com"));

    private static final Set<String> ALLOWED_TSA_PRESET_URLS =
            TSA_PRESETS.stream().map(p -> p.get("url")).collect(Collectors.toUnmodifiableSet());

    private static final int MAX_TSA_RESPONSE_SIZE = 1024 * 1024; // 1 MB
    private static final SecureRandom SECURE_RANDOM = new SecureRandom();

    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final ApplicationProperties applicationProperties;
    private final TempFileManager tempFileManager;

    @POST
    @Path("/timestamp-pdf")
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    @AutoJobPostMapping(resourceWeight = ResourceWeight.MEDIUM_WEIGHT)
    @StandardPdfResponse
    @ToolIO(produces = ToolFormat.PDF)
    @Operation(
            summary =
                    "Add an RFC 3161 document timestamp to a PDF. Run last: any later edit"
                            + " invalidates it",
            description =
                    "Contacts a trusted Time Stamp Authority (TSA) server and embeds an RFC 3161"
                            + " document timestamp into the PDF. Only a SHA-256 hash of the document is sent"
                            + " to the TSA - the PDF itself never leaves the server. Make the"
                            + " timestamp the last change to the file: any later edit invalidates"
                            + " it.")
    public ResponseEntity<Resource> timestampPdf(@BeanParam TimestampPdfRequest request)
            throws Exception {
        MultipartFile inputFile = request.getFileInput();
        ApplicationProperties.Security.Timestamp tsConfig =
                applicationProperties.getSecurity().getTimestamp();

        // Determine effective TSA URL: use request value if provided, otherwise config default
        String tsaUrl =
                (request.getTsaUrl() != null && !request.getTsaUrl().isBlank())
                        ? request.getTsaUrl()
                        : tsConfig.getDefaultTsaUrl();

        // Build allowed set: built-in presets + admin-configured custom URLs
        // Filter null/blank entries and validate protocol (TASK-6)
        Set<String> allowedUrls = new HashSet<>(ALLOWED_TSA_PRESET_URLS);
        if (tsConfig.getDefaultTsaUrl() != null
                && !tsConfig.getDefaultTsaUrl().isBlank()
                && isValidTsaUrlProtocol(tsConfig.getDefaultTsaUrl())) {
            allowedUrls.add(tsConfig.getDefaultTsaUrl());
        }
        List<String> customUrls = tsConfig.getCustomTsaUrls();
        if (customUrls != null) {
            customUrls.stream()
                    .filter(u -> u != null && !u.isBlank() && isValidTsaUrlProtocol(u))
                    .forEach(allowedUrls::add);
        }

        // Normalize for case-insensitive comparison (TASK-12)
        Set<String> normalizedAllowed =
                allowedUrls.stream()
                        .map(TimestampController::normalizeTsaUrl)
                        .collect(Collectors.toSet());

        // Validate TSA URL against allowed set to prevent SSRF
        if (!normalizedAllowed.contains(normalizeTsaUrl(tsaUrl))) {
            throw new IllegalArgumentException(
                    "TSA URL is not in the allowed list. Contact your administrator to add it"
                            + " via settings.yml (security.timestamp.customTsaUrls).");
        }

        TempFile tempOutputFile = tempFileManager.createManagedTempFile(".pdf");
        try (PDDocument document = pdfDocumentFactory.load(inputFile);
                OutputStream outputStream =
                        java.nio.file.Files.newOutputStream(tempOutputFile.getPath())) {
            PDSignature signature = new PDSignature();
            signature.setType(COSName.DOC_TIME_STAMP);
            signature.setFilter(PDSignature.FILTER_ADOBE_PPKLITE);
            signature.setSubFilter(COSName.getPDFName("ETSI.RFC3161"));
            signature.setSignDate(Calendar.getInstance());

            document.addSignature(signature, content -> requestTimestampToken(content, tsaUrl));

            document.saveIncremental(outputStream);
        } catch (Exception e) {
            tempOutputFile.close();
            throw e;
        }

        return WebResponseUtils.pdfFileToWebResponse(
                tempOutputFile,
                GeneralUtils.generateFilename(inputFile.getOriginalFilename(), ".pdf"));
    }

    private byte[] requestTimestampToken(InputStream content, String tsaUrl) throws IOException {
        HttpURLConnection connection = null;
        try {
            // Hash the PDF content byte range with SHA-256
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] buffer = new byte[8192];
            int read;
            while ((read = content.read(buffer)) != -1) {
                digest.update(buffer, 0, read);
            }
            byte[] hash = digest.digest();

            // Build the RFC 3161 timestamp request
            TimeStampRequestGenerator generator = new TimeStampRequestGenerator();
            generator.setCertReq(true);
            BigInteger nonce = BigInteger.valueOf(SECURE_RANDOM.nextLong() & Long.MAX_VALUE);
            ASN1ObjectIdentifier digestAlgorithm = NISTObjectIdentifiers.id_sha256;
            TimeStampRequest tsaRequest = generator.generate(digestAlgorithm, hash, nonce);
            byte[] requestBytes = tsaRequest.getEncoded();

            // Contact the TSA server — tsaUrl is validated against an allowlist above,
            // and redirects are disabled below to prevent SSRF via redirect.
            connection = (HttpURLConnection) URI.create(tsaUrl).toURL().openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setDoOutput(true);
            connection.setDoInput(true);
            connection.setRequestMethod("POST");
            connection.setRequestProperty("Content-Type", "application/timestamp-query");
            connection.setRequestProperty("Content-Length", String.valueOf(requestBytes.length));
            connection.setConnectTimeout(30_000);
            connection.setReadTimeout(30_000);

            try (OutputStream out = connection.getOutputStream()) {
                out.write(requestBytes);
            }

            int responseCode = connection.getResponseCode();
            if (responseCode != HttpURLConnection.HTTP_OK) {
                // Read error stream for debugging (TASK-5)
                String errorBody = readErrorStream(connection);
                throw new IOException(
                        "TSA server returned HTTP "
                                + responseCode
                                + " for URL: "
                                + tsaUrl
                                + (errorBody.isEmpty() ? "" : " — " + errorBody));
            }

            // Read response with size limit to prevent OOM (TASK-4)
            byte[] responseBytes;
            try (InputStream in = connection.getInputStream()) {
                responseBytes = in.readNBytes(MAX_TSA_RESPONSE_SIZE);
                if (in.read() != -1) {
                    throw new IOException(
                            "TSA response exceeds maximum allowed size of "
                                    + MAX_TSA_RESPONSE_SIZE
                                    + " bytes");
                }
            }

            // Parse and validate the TSA response
            TimeStampResponse tsaResponse = new TimeStampResponse(responseBytes);
            tsaResponse.validate(tsaRequest);

            TimeStampToken token = tsaResponse.getTimeStampToken();
            if (token == null) {
                throw new IOException(
                        "TSA server did not return a timestamp token. Status: "
                                + tsaResponse.getStatus());
            }

            log.info(
                    "RFC 3161 timestamp obtained from {} at {}",
                    tsaUrl,
                    token.getTimeStampInfo().getGenTime());

            return token.getEncoded();

        } catch (IOException e) {
            throw e;
        } catch (Exception e) {
            throw new IOException(
                    "Failed to obtain RFC 3161 timestamp from " + tsaUrl + ": " + e.getMessage(),
                    e);
        } finally {
            // Always disconnect to release the underlying socket (TASK-1)
            if (connection != null) {
                connection.disconnect();
            }
        }
    }

    private static boolean isValidTsaUrlProtocol(String url) {
        String lower = url.toLowerCase(Locale.ROOT);
        return lower.startsWith("http://") || lower.startsWith("https://");
    }

    private static String normalizeTsaUrl(String url) {
        try {
            URI uri = URI.create(url.trim());
            String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
            String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase(Locale.ROOT);
            int port = uri.getPort();
            String path = uri.getPath() == null ? "" : uri.getPath();
            return scheme + "://" + host + (port == -1 ? "" : ":" + port) + path;
        } catch (Exception e) {
            return url.toLowerCase(Locale.ROOT);
        }
    }

    private static String readErrorStream(HttpURLConnection connection) {
        try (InputStream err = connection.getErrorStream()) {
            if (err == null) return "";
            byte[] body = err.readNBytes(2048);
            return new String(body, StandardCharsets.UTF_8).trim();
        } catch (IOException e) {
            return "";
        }
    }
}
