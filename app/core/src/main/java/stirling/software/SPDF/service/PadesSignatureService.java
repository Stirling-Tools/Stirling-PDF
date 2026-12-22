package stirling.software.SPDF.service;

import java.io.IOException;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.Path;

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
        signer.setTimestamper(
                signedData -> {
                    try {
                        CMSSignedData stamped =
                                timestampAuthority.addSignatureTimestamp(signedData, tsaUrl);
                        attempt.timestamped = true;
                        return stamped;
                    } catch (IOException e) {
                        if (required) {
                            throw ExceptionUtils.createIllegalArgumentException(
                                    "error.timestampUnavailable",
                                    "The timestamp server {0} could not be reached: {1}. Try"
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
        if (!profile.timestamped() || !attempt.timestamped()) {
            Files.copy(signedPdf, output);
            return PadesLevel.B_B;
        }
        if (!profile.level().includes(PadesLevel.B_LT)) {
            Files.copy(signedPdf, output);
            return PadesLevel.B_T;
        }
        try (TempFile withDss = tempFileManager.createManagedTempFile(".pdf")) {
            try (OutputStream dssOut = Files.newOutputStream(withDss.getPath())) {
                ValidationInfoEmbedder.embed(signedPdf.toFile(), dssOut, revocationSource);
            } catch (IllegalArgumentException e) {
                if (e instanceof RevokedCertificateException || !profile.accepts(PadesLevel.B_T)) {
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
                DocumentTimestamps.add(document, timestampAuthority, profile.tsaUrl());
                document.saveIncremental(output);
            }
            return PadesLevel.B_LTA;
        }
    }
}
