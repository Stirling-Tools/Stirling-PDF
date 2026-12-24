package stirling.software.SPDF.service;

import java.io.IOException;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.bouncycastle.cms.CMSSignedData;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.pdf.signature.CreateSignatureBase;
import stirling.software.SPDF.pdf.signature.DocumentTimestamps;
import stirling.software.SPDF.pdf.signature.HttpRevocationSource;
import stirling.software.SPDF.pdf.signature.RevocationSource;
import stirling.software.SPDF.pdf.signature.RevokedCertificateException;
import stirling.software.SPDF.pdf.signature.ValidationInfoEmbedder;
import stirling.software.common.service.SsrfProtectionService;
import stirling.software.common.signing.PadesLevel;
import stirling.software.common.signing.SignatureProfile;
import stirling.software.common.util.ExceptionUtils;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;

/**
 * Builds PAdES baseline signatures above B-B: the signature timestamp for B-T, the Document
 * Security Store for B-LT and the archive document timestamp for B-LTA.
 *
 * <p>Call {@link #resolve} before signing so an unusable TSA is refused before the key is touched,
 * {@link #configure} on the signer, then {@link #extend} on the signed file. An automatic profile
 * drops a level instead of failing when the TSA or the revocation data cannot be reached, down to
 * its floor; a strict one fails.
 */
@Slf4j
@Service
public class PadesSignatureService {

    // A firewall that drops packets makes every lookup time out, and a chain needs several.
    private static final Duration AUTOMATIC_EVIDENCE_BUDGET = Duration.ofSeconds(20);
    private static final Duration REQUIRED_EVIDENCE_BUDGET = Duration.ofSeconds(60);

    /** Bytes reserved in the PDF for a signature timestamp; public TSAs send 5 to 8 KB. */
    public static final int TIMESTAMP_ALLOWANCE = 16384;

    private final TimestampAuthorityService timestampAuthority;
    private final RevocationSource revocationSource;
    private final TempFileManager tempFileManager;

    @Autowired
    public PadesSignatureService(
            TimestampAuthorityService timestampAuthority,
            SsrfProtectionService ssrfProtectionService,
            TempFileManager tempFileManager) {
        this(
                timestampAuthority,
                new HttpRevocationSource(ssrfProtectionService::isUrlAllowed),
                tempFileManager);
    }

    public PadesSignatureService(
            TimestampAuthorityService timestampAuthority,
            RevocationSource revocationSource,
            TempFileManager tempFileManager) {
        this.timestampAuthority = timestampAuthority;
        this.revocationSource = revocationSource;
        this.tempFileManager = tempFileManager;
    }

    /** Whether the signature timestamp was applied; set by the signer during signing. */
    public static final class Attempt {
        private volatile boolean timestamped;

        public boolean timestamped() {
            return timestamped;
        }
    }

    /**
     * {@code profile} with its TSA URL checked against the allowlist and defaulted, or cleared when
     * the level needs no timestamp.
     *
     * @throws IllegalArgumentException when the TSA URL is not allowed
     */
    public SignatureProfile resolve(SignatureProfile profile) {
        if (!profile.timestamped()) {
            return profile.withTsaUrl(null);
        }
        if (profile.automatic()
                && !profile.floor().includes(PadesLevel.B_T)
                && !timestampAuthority.hasUrl(profile.tsaUrl())) {
            // No TSA requested or configured: automatic signing stays offline instead of failing.
            return SignatureProfile.strict(profile.floor(), null, profile.certificationLevel());
        }
        return profile.withTsaUrl(timestampAuthority.resolveUrl(profile.tsaUrl()));
    }

    /**
     * Sets the signature timestamp on {@code signer}; {@code profile} must come from resolve. Pass
     * the returned attempt to {@link #extend}.
     */
    public Attempt configure(CreateSignatureBase signer, SignatureProfile profile) {
        Attempt attempt = new Attempt();
        if (!profile.timestamped()) {
            return attempt;
        }
        String tsaUrl = profile.tsaUrl();
        boolean required = profile.floor().includes(PadesLevel.B_T);
        TimestampAuthorityService.Patience patience =
                required
                        ? TimestampAuthorityService.Patience.REQUIRED
                        : TimestampAuthorityService.Patience.OPTIONAL;
        signer.setTimestamper(
                signedData -> {
                    try {
                        CMSSignedData stamped =
                                timestampAuthority.addSignatureTimestamp(
                                        signedData, tsaUrl, patience);
                        int added = stamped.getEncoded().length - signedData.getEncoded().length;
                        if (added > TIMESTAMP_ALLOWANCE) {
                            throw new IOException(
                                    "its timestamp is too large to embed (" + added + " bytes)");
                        }
                        attempt.timestamped = true;
                        return stamped;
                    } catch (IOException e) {
                        if (required) {
                            throw ExceptionUtils.createIllegalArgumentException(
                                    "error.timestampUnavailable",
                                    "No timestamp from the server {0}: {1}. Try"
                                            + " another timestamp server, or a lower signature"
                                            + " level.",
                                    tsaUrl,
                                    e.getMessage());
                        }
                        log.warn(
                                "Timestamp from {} failed, signing without one: {}",
                                tsaUrl,
                                e.getMessage());
                        return signedData;
                    }
                });
        return attempt;
    }

    /** Whether {@link #extend} has anything to add once the signature is written. */
    public static boolean needsExtension(SignatureProfile profile) {
        return profile.level().includes(PadesLevel.B_LT);
    }

    /** The level a signature reaches on its own, before {@link #extend}. */
    public static PadesLevel signedLevel(Attempt attempt) {
        return attempt.timestamped() ? PadesLevel.B_T : PadesLevel.B_B;
    }

    /**
     * Writes {@code signedPdf} to {@code output}, appending the validation data and archive
     * timestamp the level asks for as incremental updates.
     *
     * @return the level the output reaches
     * @throws IllegalArgumentException when the profile's floor cannot be reached
     */
    public PadesLevel extend(
            Path signedPdf, OutputStream output, SignatureProfile profile, Attempt attempt)
            throws IOException {
        if (!needsExtension(profile) || !attempt.timestamped()) {
            Files.copy(signedPdf, output);
            return signedLevel(attempt);
        }
        boolean mayFallBack = profile.accepts(PadesLevel.B_T);
        try (TempFile withDss = tempFileManager.createManagedTempFile(".pdf")) {
            try (OutputStream dssOut = Files.newOutputStream(withDss.getPath())) {
                ValidationInfoEmbedder.embed(
                        signedPdf.toFile(),
                        dssOut,
                        revocationSource.within(
                                mayFallBack
                                        ? AUTOMATIC_EVIDENCE_BUDGET
                                        : REQUIRED_EVIDENCE_BUDGET));
            } catch (IOException | RuntimeException e) {
                if (e instanceof RevokedCertificateException || !mayFallBack) {
                    throw e;
                }
                log.info("Keeping the signature at B-T: {}", e.getMessage());
                Files.copy(signedPdf, output);
                return PadesLevel.B_T;
            }
            if (!profile.level().includes(PadesLevel.B_LTA)) {
                Files.copy(withDss.getPath(), output);
                return PadesLevel.B_LT;
            }
            try (PDDocument document = Loader.loadPDF(withDss.getFile())) {
                DocumentTimestamps.add(document, timestampAuthority, profile.tsaUrl(), true);
                document.saveIncremental(output);
            }
            return PadesLevel.B_LTA;
        }
    }
}
