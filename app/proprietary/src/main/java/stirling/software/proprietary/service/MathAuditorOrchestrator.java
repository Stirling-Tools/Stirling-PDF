package stirling.software.proprietary.service;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.math.BigDecimal;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.UUID;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.service.UserServiceInterface;
import stirling.software.proprietary.model.api.ai.Evidence;
import stirling.software.proprietary.model.api.ai.Folio;
import stirling.software.proprietary.model.api.ai.FolioManifest;
import stirling.software.proprietary.model.api.ai.FolioType;
import stirling.software.proprietary.model.api.ai.Requisition;
import stirling.software.proprietary.model.api.ai.Verdict;

import tools.jackson.databind.ObjectMapper;

/**
 * Orchestrator for the Math Auditor Agent (mathAuditorAgent).
 *
 * <p>Manages a four-step Java-Python protocol:
 *
 * <ol>
 *   <li>Classify all pages cheaply with PDFBox (no OCR or table extraction yet).
 *   <li>Send the {@link FolioManifest} to the Python Examiner; receive a {@link Requisition}.
 *   <li>Fulfil the Requisition (text / tables / OCR) for only the requested pages.
 *   <li>Send the {@link Evidence} to the Python Auditor; receive a {@link Verdict}.
 * </ol>
 *
 * <p>The raw PDF never leaves Java. Python only receives structured text and CSV data.
 */
@Slf4j
@Service
public class MathAuditorOrchestrator {

    private static final String EXAMINE_PATH = "/api/v1/ai/math-auditor-agent/examine";
    private static final String DELIBERATE_PATH = "/api/v1/ai/math-auditor-agent/deliberate";

    private final AiEngineClient aiEngineClient;
    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final PdfContentExtractor pdfContentExtractor;
    private final ObjectMapper objectMapper;
    private final UserServiceInterface userService;

    public MathAuditorOrchestrator(
            AiEngineClient aiEngineClient,
            CustomPDFDocumentFactory pdfDocumentFactory,
            PdfContentExtractor pdfContentExtractor,
            ObjectMapper objectMapper,
            @Autowired(required = false) UserServiceInterface userService) {
        this.aiEngineClient = aiEngineClient;
        this.pdfDocumentFactory = pdfDocumentFactory;
        this.pdfContentExtractor = pdfContentExtractor;
        this.objectMapper = objectMapper;
        this.userService = userService;
    }

    private String currentUserId() {
        return userService != null ? userService.getCurrentUsername() : null;
    }

    /**
     * Run a full math audit against the supplied PDF file.
     *
     * @param pdfFile The uploaded PDF to audit.
     * @param tolerance Arithmetic tolerance — differences smaller than this are ignored.
     * @return The Auditor's final Verdict.
     */
    public Verdict audit(MultipartFile pdfFile, BigDecimal tolerance) throws IOException {
        String sessionId = UUID.randomUUID().toString();
        log.info(
                "[math-auditor-agent] audit started session={} file={} tolerance={}",
                sessionId,
                pdfFile.getOriginalFilename(),
                tolerance);

        try (PDDocument document = pdfDocumentFactory.load(pdfFile)) {
            // Round 1: classify pages cheaply; send manifest; get requisition
            List<FolioType> folioTypes = classifyPages(document);
            FolioManifest manifest =
                    new FolioManifest(sessionId, document.getNumberOfPages(), folioTypes, 1);

            Requisition requisition = callExamine(manifest);
            log.info(
                    "[math-auditor-agent] session={} requisition received: {}",
                    sessionId,
                    requisition.rationale());

            // Round 2: fulfil the requisition and get verdict
            Evidence evidence = fulfil(document, pdfFile, sessionId, requisition, 2, true);
            Verdict verdict = callDeliberate(evidence, tolerance);

            if (verdict == null) {
                log.error(
                        "[math-auditor-agent] session={} null Verdict from deliberate", sessionId);
                throw new IllegalStateException("Math Auditor Agent returned null Verdict");
            }

            log.info(
                    "[math-auditor-agent] session={} verdict: {} errors, {} warnings,"
                            + " clean={}",
                    sessionId,
                    verdict.errorCount(),
                    verdict.warningCount(),
                    verdict.clean());
            return verdict;
        }
    }

    // -----------------------------------------------------------------------
    // Python engine calls
    // -----------------------------------------------------------------------

    private Requisition callExamine(FolioManifest manifest) throws IOException {
        String requestBody = objectMapper.writeValueAsString(manifest);
        log.info(
                "[math-auditor-agent] POST {} session={} round={}",
                EXAMINE_PATH,
                manifest.sessionId(),
                manifest.round());
        String responseBody = aiEngineClient.post(EXAMINE_PATH, requestBody, currentUserId());
        return objectMapper.readValue(responseBody, Requisition.class);
    }

    private Verdict callDeliberate(Evidence evidence, BigDecimal tolerance) throws IOException {
        String path = DELIBERATE_PATH + "?tolerance=" + tolerance.toPlainString();
        String requestBody = objectMapper.writeValueAsString(evidence);
        log.info(
                "[math-auditor-agent] POST {} session={} round={} final={}",
                path,
                evidence.sessionId(),
                evidence.round(),
                evidence.finalRound());
        String responseBody = aiEngineClient.post(path, requestBody, currentUserId());
        return objectMapper.readValue(responseBody, Verdict.class);
    }

    // -----------------------------------------------------------------------
    // Page classification
    // -----------------------------------------------------------------------

    private List<FolioType> classifyPages(PDDocument document) throws IOException {
        List<FolioType> types = new ArrayList<>();
        for (int page = 1; page <= document.getNumberOfPages(); page++) {
            types.add(pdfContentExtractor.classifyPage(document, page));
        }
        return types;
    }

    // -----------------------------------------------------------------------
    // Requisition fulfilment
    // -----------------------------------------------------------------------

    private Evidence fulfil(
            PDDocument document,
            MultipartFile pdfFile,
            String sessionId,
            Requisition requisition,
            int round,
            boolean finalRound)
            throws IOException {

        List<Integer> allPages =
                union(requisition.needText(), requisition.needTables(), requisition.needOcr());
        int totalPages = document.getNumberOfPages();
        allPages.removeIf(page -> page < 0 || page >= totalPages);
        if (allPages.isEmpty()) {
            log.warn(
                    "[math-auditor-agent] session={} all requested pages are out of bounds",
                    sessionId);
        }
        List<Folio> folios = new ArrayList<>();
        List<Integer> unauditablePages = new ArrayList<>();
        try (RoundTables roundTables =
                new RoundTables(pdfFile, pdfContentExtractor.tableTimeout().toNanos(), sessionId)) {
            for (int page : allPages) {
                // Page indices from Python are 0-based; PdfContentExtractor uses 1-based
                int pageNumber = page + 1;
                String text = null;
                List<String> tables = null;
                String ocrText = null;

                if (contains(requisition.needText(), page)) {
                    text = pdfContentExtractor.extractPageTextRaw(document, pageNumber);
                }
                if (contains(requisition.needTables(), page)) {
                    tables = tablesOrNull(pageNumber, roundTables);
                    if (tables == null) {
                        unauditablePages.add(page);
                    }
                }
                if (contains(requisition.needOcr(), page)) {
                    log.warn(
                            "[math-auditor-agent] session={} OCR requested for page {} but not yet"
                                    + " wired - marking unauditable",
                            sessionId,
                            page);
                    if (!unauditablePages.contains(page)) {
                        unauditablePages.add(page);
                    }
                }

                if (text != null || tables != null) {
                    folios.add(new Folio(page, text, tables, ocrText, null));
                }
            }
        }

        log.info(
                "[math-auditor-agent] session={} fulfilled round {} with {} folios, {}"
                        + " unauditable pages",
                sessionId,
                round,
                folios.size(),
                unauditablePages.size());
        return new Evidence(sessionId, folios, round, finalRound, unauditablePages);
    }

    /**
     * The page's tables, or null when they cannot be read: the conversion failed, or the round's
     * shared table time ran out. One bad page then costs only that page, and a slow document takes
     * at most one Office Convert timeout per round rather than one per page. Only time spent here,
     * failed calls included, counts against the budget, so text extraction never uses it up.
     */
    private List<String> tablesOrNull(int pageNumber, RoundTables round) throws IOException {
        Duration left = Duration.ofNanos(round.nanosLeft);
        if (left.isNegative() || left.isZero()) {
            log.warn(
                    "[math-auditor-agent] session={} table time used up before page {}",
                    round.sessionId,
                    pageNumber);
            return null;
        }
        long start = System.nanoTime();
        try {
            return pdfContentExtractor.extractTablesAsCsv(round.pdf(), pageNumber, left);
        } catch (IOException | RuntimeException e) {
            if (Thread.currentThread().isInterrupted()) {
                throw e;
            }
            log.warn(
                    "[math-auditor-agent] session={} tables on page {} could not be read: {}",
                    round.sessionId,
                    pageNumber,
                    e.getMessage());
            return null;
        } finally {
            round.nanosLeft -= System.nanoTime() - start;
        }
    }

    /**
     * One round's table extraction: the Office Convert time it has left, in nanoseconds, and a
     * private copy of the upload for the conversions to open, written on first use. The copy keeps
     * the audit's own {@link PDDocument} away from a timed-out worker that is still reading.
     */
    private static final class RoundTables implements AutoCloseable {
        private final MultipartFile upload;
        private final String sessionId;
        private long nanosLeft;
        private Path copy;

        private RoundTables(MultipartFile upload, long nanosLeft, String sessionId) {
            this.upload = upload;
            this.nanosLeft = nanosLeft;
            this.sessionId = sessionId;
        }

        private Path pdf() throws IOException {
            if (copy == null) {
                Path file = Files.createTempFile("math-auditor-", ".pdf");
                // Files.copy with REPLACE_EXISTING would delete the owner-only temp file and create
                // one other local users can read
                try (InputStream in = upload.getInputStream();
                        OutputStream out = Files.newOutputStream(file)) {
                    in.transferTo(out);
                } catch (IOException | RuntimeException e) {
                    Files.deleteIfExists(file);
                    throw e;
                }
                copy = file;
            }
            return copy;
        }

        @Override
        public void close() {
            if (copy == null) {
                return;
            }
            try {
                Files.deleteIfExists(copy);
            } catch (IOException e) {
                // Windows refuses while an abandoned worker still holds the file open
                log.debug(
                        "[math-auditor-agent] session={} table copy still open, deleting at exit",
                        sessionId);
                copy.toFile().deleteOnExit();
            }
        }
    }

    // -----------------------------------------------------------------------
    // Helpers
    // -----------------------------------------------------------------------

    @SafeVarargs
    private static List<Integer> union(List<Integer>... lists) {
        List<Integer> result = new ArrayList<>();
        for (List<Integer> list : lists) {
            if (list != null) {
                for (int page : list) {
                    if (!result.contains(page)) {
                        result.add(page);
                    }
                }
            }
        }
        Collections.sort(result);
        return result;
    }

    private static boolean contains(List<Integer> list, int value) {
        return list != null && list.contains(value);
    }
}
