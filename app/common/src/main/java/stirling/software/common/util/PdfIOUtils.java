package stirling.software.common.util;

import java.io.BufferedOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Deque;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.zip.Deflater;

import org.apache.pdfbox.cos.COSArray;
import org.apache.pdfbox.cos.COSBase;
import org.apache.pdfbox.cos.COSDictionary;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.cos.COSObject;
import org.apache.pdfbox.cos.COSStream;
import org.apache.pdfbox.pdfwriter.COSStandardOutputStream;
import org.apache.pdfbox.pdfwriter.COSWriter;
import org.apache.pdfbox.pdfwriter.compress.CompressParameters;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDDocumentCatalog;
import org.apache.pdfbox.pdmodel.PDPage;

/** Writes PDF documents through a large buffer so file-backed outputs use fewer, larger writes. */
public final class PdfIOUtils {

    private static final int OUTPUT_BUFFER_BYTES = 256 * 1024;
    private static final long MIN_COMPRESS_STREAM_BYTES = 1024;
    private static final long MAX_COMPRESS_STREAM_BYTES = 8L * 1024 * 1024;
    private static final int MAX_PREFETCH_STREAMS =
            Math.max(2, Math.min(Runtime.getRuntime().availableProcessors(), 10));
    private static final int DEFLATE_LEVEL = Deflater.BEST_SPEED;

    private PdfIOUtils() {}

    public static void save(PDDocument document, File target) throws IOException {
        save(document, target.toPath());
    }

    public static void save(PDDocument document, Path target) throws IOException {
        try (OutputStream out =
                new BufferedOutputStream(Files.newOutputStream(target), OUTPUT_BUFFER_BYTES)) {
            document.save(out);
        }
    }

    public static void save(PDDocument document, Path target, CompressParameters compression)
            throws IOException {
        try (OutputStream out =
                new BufferedOutputStream(Files.newOutputStream(target), OUTPUT_BUFFER_BYTES)) {
            document.save(out, compression);
        }
    }

    public static void save(PDDocument document, File target, CompressParameters compression)
            throws IOException {
        try (OutputStream out =
                new BufferedOutputStream(
                        Files.newOutputStream(target.toPath()), OUTPUT_BUFFER_BYTES)) {
            document.save(out, compression);
        }
    }

    /**
     * Returns {@code true} when {@code doc}'s pages can be moved directly into a new {@link
     * PDDocument} for zero-temp streaming merge/split without dropping catalog-level structures
     * (forms, outlines, tag trees, named destinations/attachments, layers, output intents, or
     * encryption).
     */
    public static boolean isEligibleForFastPageTransfer(PDDocument doc) {
        if (doc == null || doc.isEncrypted() || doc.getNumberOfPages() == 0) {
            return false;
        }
        PDDocumentCatalog catalog = doc.getDocumentCatalog();
        if (catalog == null) {
            return false;
        }
        if (catalog.getAcroForm(null) != null
                || catalog.getDocumentOutline() != null
                || catalog.getStructureTreeRoot() != null
                || catalog.getNames() != null
                || catalog.getOCProperties() != null) {
            return false;
        }
        COSDictionary catalogDict = catalog.getCOSObject();
        return catalogDict.getDictionaryObject(COSName.OPEN_ACTION) == null
                && catalogDict.getDictionaryObject(COSName.AA) == null
                && catalogDict.getDictionaryObject(COSName.OUTPUT_INTENTS) == null
                && catalogDict.getDictionaryObject(COSName.getPDFName("Collection")) == null;
    }

    /**
     * Copies the four PDF-spec inheritable page-tree attributes onto {@code page}'s own dictionary
     * before re-parenting it into another {@link PDDocument}.
     */
    public static void materializeInheritedPageAttributes(PDPage page) {
        COSDictionary dict = page.getCOSObject();
        if (dict.getItem(COSName.MEDIA_BOX) == null && page.getMediaBox() != null) {
            page.setMediaBox(page.getMediaBox());
        }
        if (dict.getItem(COSName.CROP_BOX) == null && page.getCropBox() != null) {
            page.setCropBox(page.getCropBox());
        }
        if (dict.getItem(COSName.RESOURCES) == null && page.getResources() != null) {
            page.setResources(page.getResources());
        }
        if (dict.getItem(COSName.ROTATE) == null && page.getRotation() != 0) {
            page.setRotation(page.getRotation());
        }
    }

    /**
     * Streams {@code document} to {@code out}, compressing large uncompressed page streams on the
     * fly with FlateDecode across worker threads so raw-stream PDFs do not bloat without adding an
     * intermediate temp file or mutating the source streams. Documents that are encrypted or have
     * no eligible uncompressed streams fall through to {@link PDDocument#save(OutputStream)}.
     */
    public static void saveCompressingUncompressedStreams(PDDocument document, OutputStream out)
            throws IOException {
        boolean encrypted = document.isEncrypted() && !document.isAllSecurityToBeRemoved();
        if (encrypted) {
            document.save(out);
            return;
        }
        List<COSStream> eligible = collectUncompressedPageStreams(document);
        if (eligible.isEmpty()) {
            document.save(out);
            return;
        }
        document.getDocument().setIsXRefStream(true);
        DeflatingCOSWriter writer = null;
        try {
            try (ExecutorService pool = Executors.newVirtualThreadPerTaskExecutor()) {
                writer =
                        new DeflatingCOSWriter(
                                out, CompressParameters.DEFAULT_COMPRESSION, eligible, pool);
                try {
                    writer.write(document);
                } finally {
                    writer.cancelPending();
                }
            }
        } finally {
            // pool.close() has joined all worker threads, so native Deflater handles are safe to
            // free.
            if (writer != null) {
                writer.closeSlots();
            }
        }
    }

    private static List<COSStream> collectUncompressedPageStreams(PDDocument document) {
        List<COSStream> result = new ArrayList<>();
        Set<COSStream> seen = Collections.newSetFromMap(new IdentityHashMap<>());
        for (PDPage page : document.getPages()) {
            COSDictionary pageDict = page.getCOSObject();
            collectContentStreams(pageDict.getDictionaryObject(COSName.CONTENTS), result, seen);
            COSBase resBase = pageDict.getDictionaryObject(COSName.RESOURCES);
            if (resBase instanceof COSDictionary resources) {
                COSBase xobjsBase = resources.getDictionaryObject(COSName.XOBJECT);
                if (xobjsBase instanceof COSDictionary xobjs) {
                    for (COSName name : xobjs.keySet()) {
                        COSBase xobj = xobjs.getDictionaryObject(name);
                        if (xobj instanceof COSStream stream && isEligibleForFlate(stream)) {
                            if (seen.add(stream)) {
                                result.add(stream);
                            }
                        }
                    }
                }
            }
        }
        return result;
    }

    private static void collectContentStreams(
            COSBase base, List<COSStream> result, Set<COSStream> seen) {
        if (base instanceof COSObject ref) {
            base = ref.getObject();
        }
        if (base instanceof COSStream stream) {
            if (isEligibleForFlate(stream) && seen.add(stream)) {
                result.add(stream);
            }
        } else if (base instanceof COSArray array) {
            for (int i = 0; i < array.size(); i++) {
                collectContentStreams(array.getObject(i), result, seen);
            }
        }
    }

    private static boolean isEligibleForFlate(COSStream stream) {
        if (!stream.hasData()) {
            return false;
        }
        if (stream.containsKey(COSName.FILTER)
                || stream.containsKey(COSName.DECODE_PARMS)
                || stream.containsKey(COSName.F)) {
            return false;
        }
        long length = stream.getLength();
        return length >= MIN_COMPRESS_STREAM_BYTES && length <= MAX_COMPRESS_STREAM_BYTES;
    }

    /**
     * Reusable per-slot buffers and native {@link Deflater} so compressing hundreds of streams
     * recycles a small fixed set of arrays instead of allocating hundreds of megabytes of
     * short-lived garbage on the heap.
     */
    private static final class CompressSlot {
        final Deflater deflater = new Deflater(DEFLATE_LEVEL, false);
        byte[] rawBuf = new byte[0];
        int rawLen;
        byte[] compBuf = new byte[0];
        int compLen;

        void readFrom(COSStream stream) throws IOException {
            int expected = (int) Math.max(0, stream.getLength());
            if (rawBuf.length < expected) {
                rawBuf = new byte[Math.max(expected, 64 * 1024)];
            }
            int pos = 0;
            try (InputStream rawIn = stream.createRawInputStream()) {
                int read;
                while ((read = rawIn.read(rawBuf, pos, rawBuf.length - pos)) >= 0) {
                    pos += read;
                    if (pos == rawBuf.length) {
                        int nextByte = rawIn.read();
                        if (nextByte < 0) {
                            break;
                        }
                        rawBuf = Arrays.copyOf(rawBuf, rawBuf.length * 2);
                        rawBuf[pos++] = (byte) nextByte;
                    }
                }
            }
            rawLen = pos;
        }

        /**
         * Compresses {@code rawBuf[0..rawLen)} into {@code compBuf}; sets {@code compLen = -1} if
         * not smaller.
         */
        CompressSlot compress() {
            deflater.reset();
            deflater.setInput(rawBuf, 0, rawLen);
            deflater.finish();
            if (compBuf.length < rawLen) {
                compBuf = new byte[rawLen];
            }
            int total = 0;
            while (!deflater.finished()) {
                int remaining = rawLen - total;
                if (remaining <= 0) {
                    compLen = -1;
                    return this;
                }
                int n = deflater.deflate(compBuf, total, remaining);
                if (n > 0) {
                    total += n;
                } else if (deflater.needsInput()) {
                    break;
                }
            }
            compLen = total < rawLen ? total : -1;
            return this;
        }

        void close() {
            deflater.end();
        }
    }

    /**
     * Streams a PDF while compressing pre-identified uncompressed streams in a bounded parallel
     * lookahead window. Only the writer thread reads from {@link COSStream}, so non-thread-safe
     * backing {@code RandomAccessRead} instances are never accessed concurrently.
     */
    private static final class DeflatingCOSWriter extends COSWriter {

        private final List<COSStream> eligibleOrder;
        private final Set<COSStream> eligibleSet;
        private final Map<COSStream, Future<CompressSlot>> inflight = new IdentityHashMap<>();
        private final Deque<CompressSlot> freeSlots = new ArrayDeque<>(MAX_PREFETCH_STREAMS);
        private final List<CompressSlot> allSlots = new ArrayList<>(MAX_PREFETCH_STREAMS);
        private final ExecutorService pool;
        private int nextPrefetchIndex;

        DeflatingCOSWriter(
                OutputStream outputStream,
                CompressParameters compressParameters,
                List<COSStream> eligibleOrder,
                ExecutorService pool) {
            super(outputStream, compressParameters);
            this.eligibleOrder = eligibleOrder;
            this.eligibleSet = Collections.newSetFromMap(new IdentityHashMap<>());
            this.eligibleSet.addAll(eligibleOrder);
            this.pool = pool;
        }

        private CompressSlot acquireSlot() {
            CompressSlot slot = freeSlots.pollFirst();
            if (slot == null) {
                slot = new CompressSlot();
                allSlots.add(slot);
            }
            return slot;
        }

        void cancelPending() {
            for (Future<CompressSlot> future : inflight.values()) {
                future.cancel(true);
            }
            inflight.clear();
        }

        void closeSlots() {
            for (CompressSlot slot : allSlots) {
                slot.close();
            }
            allSlots.clear();
            freeSlots.clear();
        }

        private void fillWindow() throws IOException {
            while (inflight.size() < MAX_PREFETCH_STREAMS
                    && nextPrefetchIndex < eligibleOrder.size()) {
                COSStream stream = eligibleOrder.get(nextPrefetchIndex++);
                if (!eligibleSet.contains(stream)) {
                    continue;
                }
                CompressSlot slot = acquireSlot();
                slot.readFrom(stream);
                inflight.put(stream, pool.submit(slot::compress));
            }
        }

        @Override
        public void visitFromStream(COSStream obj) throws IOException {
            if (!eligibleSet.remove(obj)) {
                super.visitFromStream(obj);
                return;
            }
            fillWindow();
            Future<CompressSlot> future = inflight.remove(obj);
            CompressSlot slot;
            if (future != null) {
                try {
                    slot = future.get();
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    throw new IOException("Interrupted compressing PDF stream", e);
                } catch (ExecutionException e) {
                    throw new IOException("Failed compressing PDF stream", e.getCause());
                }
            } else {
                slot = acquireSlot();
                slot.readFrom(obj);
                slot.compress();
            }

            try {
                if (slot.compLen < 0) {
                    super.visitFromStream(obj);
                    return;
                }
                COSDictionary dict = new COSDictionary(obj);
                dict.setItem(COSName.FILTER, COSName.FLATE_DECODE);
                dict.setLong(COSName.LENGTH, slot.compLen);
                visitFromDictionary(dict);
                COSStandardOutputStream out = getStandardOutput();
                out.write(STREAM);
                out.writeCRLF();
                out.write(slot.compBuf, 0, slot.compLen);
                out.writeCRLF();
                out.write(ENDSTREAM);
                out.writeEOL();
            } finally {
                freeSlots.addLast(slot);
                fillWindow();
            }
        }
    }
}
