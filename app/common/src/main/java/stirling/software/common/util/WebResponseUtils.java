package stirling.software.common.util;

import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import java.util.concurrent.locks.Condition;
import java.util.concurrent.locks.ReentrantLock;

import org.apache.pdfbox.pdfwriter.compress.CompressParameters;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.springframework.core.io.AbstractResource;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.InputStreamResource;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.multipart.MultipartFile;

import io.github.pixee.security.Filenames;

import lombok.extern.slf4j.Slf4j;

@Slf4j
public class WebResponseUtils {

    public static ResponseEntity<byte[]> baosToWebResponse(
            ByteArrayOutputStream baos, String docName) throws IOException {
        return WebResponseUtils.bytesToWebResponse(baos.toByteArray(), docName);
    }

    public static ResponseEntity<byte[]> baosToWebResponse(
            ByteArrayOutputStream baos, String docName, MediaType mediaType) throws IOException {
        return WebResponseUtils.bytesToWebResponse(baos.toByteArray(), docName, mediaType);
    }

    public static ResponseEntity<byte[]> multiPartFileToWebResponse(MultipartFile file)
            throws IOException {
        String fileName = Filenames.toSimpleFileName(file.getOriginalFilename());
        MediaType mediaType = MediaType.parseMediaType(file.getContentType());

        byte[] bytes = file.getBytes();

        return bytesToWebResponse(bytes, fileName, mediaType);
    }

    /**
     * Streams a {@link MultipartFile} directly to the response without reading its bytes onto the
     * heap. When the upload is already file-backed, the response reads directly from its backing
     * file through a large transfer buffer.
     */
    public static ResponseEntity<Resource> multiPartFileToResourceResponse(MultipartFile file)
            throws IOException {
        return multiPartFileToResourceResponse(
                file, Filenames.toSimpleFileName(file.getOriginalFilename()));
    }

    /**
     * Streams an uploaded {@link MultipartFile} back as a {@link Resource} response with an
     * explicit attachment filename, reading directly from disk when file-backed.
     */
    public static ResponseEntity<Resource> multiPartFileToResourceResponse(
            MultipartFile file, String fileName) throws IOException {
        String contentType = file.getContentType();
        MediaType mediaType =
                (contentType != null && !contentType.isBlank())
                        ? MediaType.parseMediaType(contentType)
                        : MediaType.APPLICATION_PDF;

        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(mediaType);
        headers.setContentDispositionFormData("attachment", encodeAttachmentName(fileName));

        if (file instanceof FileBackedMultipartFile backed) {
            Path path = backed.getPath();
            long len = Files.size(path);
            headers.setContentLength(len);
            Resource body =
                    new FileSystemResource(path) {
                        @Override
                        public InputStream getInputStream() throws IOException {
                            return new LargeTransferInputStream(super.getInputStream());
                        }
                    };
            return new ResponseEntity<>(body, headers, HttpStatus.OK);
        }

        long size = file.getSize();
        if (size >= 0) {
            headers.setContentLength(size);
        }
        Resource body =
                new InputStreamResource(new LargeTransferInputStream(file.getInputStream()));
        return new ResponseEntity<>(body, headers, HttpStatus.OK);
    }

    /** Wraps an in-memory payload as a {@link Resource} response without writing a temp file. */
    public static ResponseEntity<Resource> bytesToResourceResponse(
            byte[] bytes, String docName, MediaType mediaType) {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(mediaType);
        headers.setContentLength(bytes.length);
        headers.setContentDispositionFormData("attachment", encodeAttachmentName(docName));
        return new ResponseEntity<>(new ByteArrayResource(bytes), headers, HttpStatus.OK);
    }

    public static ResponseEntity<byte[]> bytesToWebResponse(
            byte[] bytes, String docName, MediaType mediaType) throws IOException {

        // Return the PDF as a response
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(mediaType);
        headers.setContentLength(bytes.length);
        headers.setContentDispositionFormData("attachment", encodeAttachmentName(docName));
        return new ResponseEntity<>(bytes, headers, HttpStatus.OK);
    }

    public static ResponseEntity<byte[]> bytesToWebResponse(byte[] bytes, String docName)
            throws IOException {
        return bytesToWebResponse(bytes, docName, MediaType.APPLICATION_PDF);
    }

    public static ResponseEntity<byte[]> pdfDocToWebResponse(PDDocument document, String docName)
            throws IOException {

        // Open Byte Array and save document to it
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        document.save(baos);

        return baosToWebResponse(baos, docName);
    }

    /**
     * Save a {@link PDDocument} to a managed temp file and return it as a file-backed {@code
     * ResponseEntity<Resource>}.
     *
     * <p>The returned {@link Resource} owns the supplied {@link TempFile} — the file is deleted
     * when Spring closes the response {@link InputStream} after writing the body. This is a
     * synchronous equivalent of the previous {@code StreamingResponseBody} pattern and avoids the
     * async-dispatch hazards (response-committed races, filter incompatibility, silent write
     * failures) that {@code StreamingResponseBody} introduced.
     */
    public static ResponseEntity<Resource> pdfDocToWebResponse(
            PDDocument document, String docName, TempFileManager tempFileManager)
            throws IOException {
        TempFile tempFile = tempFileManager.createManagedTempFile(".pdf");
        try {
            PdfIOUtils.save(document, tempFile.getFile());
        } catch (IOException e) {
            tempFile.close();
            throw e;
        }
        return pdfFileToWebResponse(tempFile, docName);
    }

    /**
     * Convert a {@link TempFile} holding a PDF into a web response.
     *
     * <p>The temp file is deleted when Spring closes the response body stream.
     *
     * @param outputTempFile The temporary file to be sent as a response.
     * @param docName The name of the document.
     * @return A ResponseEntity whose body streams the file, deleting it on close.
     */
    public static ResponseEntity<Resource> pdfFileToWebResponse(
            TempFile outputTempFile, String docName) throws IOException {
        return fileToWebResponse(outputTempFile, docName, MediaType.APPLICATION_PDF);
    }

    /**
     * Convert a {@link TempFile} holding a ZIP archive into a web response.
     *
     * <p>The temp file is deleted when Spring closes the response body stream.
     *
     * @param outputTempFile The temporary file to be sent as a response.
     * @param docName The name of the document.
     * @return A ResponseEntity whose body streams the file, deleting it on close.
     */
    public static ResponseEntity<Resource> zipFileToWebResponse(
            TempFile outputTempFile, String docName) throws IOException {
        return fileToWebResponse(outputTempFile, docName, MediaType.APPLICATION_OCTET_STREAM);
    }

    /**
     * Convert a {@link TempFile} into a web response with an explicit media type.
     *
     * <p>The returned {@link ResponseEntity} carries a {@link ManagedTempFileResource} as its body.
     * Spring's {@code ResourceHttpMessageConverter} calls {@link Resource#getInputStream()} once
     * and closes the returned stream after writing — at which point the underlying {@link TempFile}
     * is deleted. Everything runs synchronously on the request thread, so write failures propagate
     * through normal Spring error handling and are logged, rather than silently truncating the
     * response.
     *
     * @param outputTempFile The temporary file to be sent as a response.
     * @param docName The name of the document.
     * @param mediaType The content type to set on the response.
     * @return A ResponseEntity whose body streams the file, deleting it on close.
     */
    public static ResponseEntity<Resource> fileToWebResponse(
            TempFile outputTempFile, String docName, MediaType mediaType) throws IOException {

        try {
            Path path = outputTempFile.getFile().toPath().normalize();
            long len = Files.size(path);
            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(mediaType);
            headers.setContentLength(len);
            headers.setContentDispositionFormData("attachment", encodeAttachmentName(docName));

            Resource body = new ManagedTempFileResource(outputTempFile);
            return new ResponseEntity<>(body, headers, HttpStatus.OK);
        } catch (IOException | RuntimeException e) {
            try {
                outputTempFile.close();
            } catch (Exception closeEx) {
                e.addSuppressed(closeEx);
            }
            throw e;
        }
    }

    private static final int STREAM_BUFFER_BYTES = 256 * 1024;

    /**
     * Streams a PDF document straight to the response without writing a response temp file. The
     * document is closed once the stream completes or fails.
     */
    public static ResponseEntity<Resource> streamingPdfToWebResponse(
            PDDocument document, String docName) {
        return streamingPdfToWebResponse(document, docName, (CompressParameters) null);
    }

    /**
     * Streams a PDF document straight to the response with explicit PDFBox compression parameters,
     * closing {@code document} and any {@code extraCleanup} resources once writing completes.
     */
    public static ResponseEntity<Resource> streamingPdfToWebResponse(
            PDDocument document,
            String docName,
            CompressParameters compression,
            AutoCloseable... extraCleanup) {
        AutoCloseable[] cleanup = combineCleanup(document, extraCleanup);
        return streamingFileToWebResponse(
                docName,
                MediaType.APPLICATION_PDF,
                out -> {
                    try (OutputStream buffered =
                            new BufferedOutputStream(out, STREAM_BUFFER_BYTES)) {
                        if (compression != null) {
                            document.save(buffered, compression);
                        } else {
                            document.save(buffered);
                        }
                    }
                },
                cleanup);
    }

    /**
     * Streams a PDF document straight to the response while compressing large uncompressed streams
     * on the fly across worker threads, closing {@code document} and {@code extraCleanup} once
     * writing completes.
     */
    public static ResponseEntity<Resource> streamingCompressedPdfToWebResponse(
            PDDocument document, String docName, AutoCloseable... extraCleanup) {
        AutoCloseable[] cleanup = combineCleanup(document, extraCleanup);
        return streamingFileToWebResponse(
                docName,
                MediaType.APPLICATION_PDF,
                out -> {
                    try (OutputStream buffered =
                            new BufferedOutputStream(out, STREAM_BUFFER_BYTES)) {
                        PdfIOUtils.saveCompressingUncompressedStreams(document, buffered);
                    }
                },
                cleanup);
    }

    private static AutoCloseable[] combineCleanup(AutoCloseable first, AutoCloseable... rest) {
        if (rest == null || rest.length == 0) {
            return new AutoCloseable[] {first};
        }
        AutoCloseable[] all = new AutoCloseable[rest.length + 1];
        all[0] = first;
        System.arraycopy(rest, 0, all, 1, rest.length);
        return all;
    }

    /** Writes a response body directly to the client, pulling back-pressure through a pipe. */
    @FunctionalInterface
    public interface ResponseStreamWriter {
        void writeTo(OutputStream out) throws Exception;
    }

    /**
     * Return a response whose body is generated while it is sent, avoiding a complete response temp
     * file. The writer runs on a virtual thread; the wrapped resources are closed before EOF is
     * signalled to the client.
     */
    public static ResponseEntity<Resource> streamingFileToWebResponse(
            String docName,
            MediaType mediaType,
            ResponseStreamWriter writer,
            AutoCloseable... cleanup) {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(mediaType);
        headers.setContentDispositionFormData("attachment", encodeAttachmentName(docName));
        return new ResponseEntity<>(
                new StreamingResponseResource(writer, cleanup), headers, HttpStatus.OK);
    }

    /** Resource that pulls a generated response from a producer thread on first read. */
    public static final class StreamingResponseResource extends AbstractResource {
        private final ResponseStreamWriter writer;
        private final AutoCloseable[] cleanup;
        private final AtomicBoolean claimed = new AtomicBoolean();

        StreamingResponseResource(ResponseStreamWriter writer, AutoCloseable... cleanup) {
            this.writer = writer;
            this.cleanup = cleanup;
        }

        @Override
        public String getDescription() {
            return "streaming response";
        }

        @Override
        public boolean exists() {
            return true;
        }

        @Override
        public boolean isReadable() {
            return true;
        }

        @Override
        public long contentLength() {
            return -1;
        }

        @Override
        public InputStream getInputStream() throws IOException {
            if (!claimed.compareAndSet(false, true)) {
                throw new IOException("Streaming response can only be read once");
            }
            ChunkPipe pipe = new ChunkPipe();
            AtomicReference<Throwable> failure = new AtomicReference<>();
            Thread.ofVirtual()
                    .name("spdf-response-stream")
                    .start(
                            () -> {
                                try {
                                    writer.writeTo(pipe);
                                    pipe.flush();
                                } catch (Throwable t) {
                                    failure.set(t);
                                } finally {
                                    closeCleanup();
                                    pipe.finish();
                                }
                            });
            return pipe.inputStream(failure);
        }

        private void closeCleanup() {
            for (AutoCloseable resource : cleanup) {
                if (resource == null) {
                    continue;
                }
                try {
                    resource.close();
                } catch (Exception e) {
                    log.warn("Failed to clean up streaming response resource", e);
                }
            }
        }
    }

    /**
     * Fixed-slot byte pipe: bounded memory, lazily allocated slots so small responses stay cheap,
     * producer blocks on backpressure, and {@code transferTo} writes straight from each slot.
     */
    private static final class ChunkPipe extends OutputStream {
        private static final int SLOT_SIZE = 256 * 1024;
        private static final int SLOTS = 8;

        private final byte[][] buffers = new byte[SLOTS][];
        private final int[] lengths = new int[SLOTS];
        private final ReentrantLock lock = new ReentrantLock();
        private final Condition notEmpty = lock.newCondition();
        private final Condition notFull = lock.newCondition();
        private int writeIndex;
        private int readIndex;
        private int filled;
        private boolean writerDone;
        private volatile boolean readerClosed;

        @Override
        public void write(int b) throws IOException {
            write(new byte[] {(byte) b}, 0, 1);
        }

        @Override
        public void write(byte[] b, int off, int len) throws IOException {
            while (len > 0) {
                int count;
                lock.lock();
                try {
                    while (filled == SLOTS && !readerClosed) {
                        notFull.await();
                    }
                    if (readerClosed) {
                        throw new IOException("Response stream closed");
                    }
                    count = Math.min(len, SLOT_SIZE);
                    byte[] slot = buffers[writeIndex];
                    if (slot == null) {
                        slot = new byte[SLOT_SIZE];
                        buffers[writeIndex] = slot;
                    }
                    System.arraycopy(b, off, slot, 0, count);
                    lengths[writeIndex] = count;
                    writeIndex = (writeIndex + 1) % SLOTS;
                    filled++;
                    notEmpty.signal();
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    throw new IOException("Interrupted writing stream", e);
                } finally {
                    lock.unlock();
                }
                off += count;
                len -= count;
            }
        }

        void finish() {
            lock.lock();
            try {
                writerDone = true;
                notEmpty.signalAll();
            } finally {
                lock.unlock();
            }
        }

        private static void throwIfFailed(AtomicReference<Throwable> failure) throws IOException {
            Throwable t = failure.get();
            if (t == null) {
                return;
            }
            if (t instanceof IOException io) {
                throw io;
            }
            if (t instanceof Error error) {
                throw error;
            }
            throw new IOException("Response stream failed", t);
        }

        InputStream inputStream(AtomicReference<Throwable> failure) {
            return new InputStream() {
                private int slotPosition;
                private int slotLength;
                private boolean holdingSlot;
                private boolean closed;

                @Override
                public int read() throws IOException {
                    if (!ensureData()) {
                        return -1;
                    }
                    return buffers[readIndex][slotPosition++] & 0xFF;
                }

                @Override
                public int read(byte[] b, int off, int len) throws IOException {
                    if (len == 0) {
                        return 0;
                    }
                    if (!ensureData()) {
                        return -1;
                    }
                    int count = Math.min(len, slotLength - slotPosition);
                    System.arraycopy(buffers[readIndex], slotPosition, b, off, count);
                    slotPosition += count;
                    return count;
                }

                @Override
                public long transferTo(OutputStream out) throws IOException {
                    long transferred = 0;
                    while (ensureData()) {
                        int count = slotLength - slotPosition;
                        out.write(buffers[readIndex], slotPosition, count);
                        slotPosition = slotLength;
                        transferred += count;
                    }
                    return transferred;
                }

                private boolean ensureData() throws IOException {
                    if (slotPosition < slotLength) {
                        return true;
                    }
                    if (holdingSlot) {
                        releaseSlot();
                    }
                    lock.lock();
                    try {
                        while (filled == 0 && !writerDone && !closed) {
                            try {
                                notEmpty.await(100, TimeUnit.MILLISECONDS);
                            } catch (InterruptedException e) {
                                Thread.currentThread().interrupt();
                                throw new IOException("Interrupted reading stream", e);
                            }
                        }
                        if (closed) {
                            return false;
                        }
                        if (filled == 0) {
                            throwIfFailed(failure);
                            return false;
                        }
                        slotLength = lengths[readIndex];
                        slotPosition = 0;
                        holdingSlot = true;
                        return true;
                    } finally {
                        lock.unlock();
                    }
                }

                private void releaseSlot() {
                    lock.lock();
                    try {
                        holdingSlot = false;
                        readIndex = (readIndex + 1) % SLOTS;
                        filled--;
                        notFull.signal();
                    } finally {
                        lock.unlock();
                    }
                }

                @Override
                public void close() {
                    closed = true;
                    readerClosed = true;
                    lock.lock();
                    try {
                        notFull.signalAll();
                        notEmpty.signalAll();
                    } finally {
                        lock.unlock();
                    }
                }
            };
        }
    }

    private static String encodeAttachmentName(String docName) {
        return RegexPatternUtils.getInstance()
                .getPlusSignPattern()
                .matcher(URLEncoder.encode(docName, StandardCharsets.UTF_8))
                .replaceAll("%20");
    }

    /**
     * {@link Resource} backed by a {@link TempFile}. The underlying temp file is deleted when the
     * response {@code InputStream} is closed — i.e. after Spring has finished writing the body. Any
     * {@link IOException} during the copy is logged via {@link ClosingInputStream} and propagates
     * through Spring's normal error path. Since response headers are committed before the body
     * transfer begins, a mid-body failure manifests as a server-side log entry plus an aborted
     * connection rather than a silently-truncated success — which is the behaviour this class was
     * added to restore.
     *
     * <p><b>Single-use contract:</b> {@link #getInputStream()} is intended to be called once by
     * Spring's {@code ResourceHttpMessageConverter} on the normal write path. After the returned
     * stream is closed the backing temp file is deleted, so subsequent {@code getInputStream()}
     * calls will either see a deleted file (tests that mock {@link TempFile#close()} are an
     * exception) or fail at read time. Callers that need to re-read the body must copy it first.
     */
    public static final class ManagedTempFileResource extends FileSystemResource {

        private final TempFile tempFile;

        public ManagedTempFileResource(TempFile tempFile) {
            super(tempFile.getFile());
            this.tempFile = tempFile;
        }

        @Override
        public InputStream getInputStream() throws IOException {
            InputStream source;
            try {
                source = super.getInputStream();
            } catch (IOException e) {
                // Opening the input stream already failed; make sure we don't leak the temp file.
                try {
                    tempFile.close();
                } catch (Exception closeEx) {
                    e.addSuppressed(closeEx);
                }
                throw e;
            }
            return new ClosingInputStream(source, tempFile);
        }
    }

    /**
     * Overrides {@link InputStream#transferTo(OutputStream)} with a large buffer so Spring's {@code
     * ResourceHttpMessageConverter} moves file responses in large reads/writes instead of 16 KiB
     * chunks.
     */
    private static class LargeTransferInputStream extends FilterInputStream {

        LargeTransferInputStream(InputStream delegate) {
            super(delegate);
        }

        @Override
        public long transferTo(OutputStream out) throws IOException {
            byte[] buffer = new byte[STREAM_BUFFER_BYTES];
            long transferred = 0;
            int read;
            while ((read = read(buffer, 0, buffer.length)) >= 0) {
                if (read > 0) {
                    out.write(buffer, 0, read);
                    transferred += read;
                }
            }
            return transferred;
        }
    }

    /**
     * Stream wrapper that deletes its backing {@link TempFile} on close. Logs — but does not
     * swallow — any IOException that happens while reading the body, so upstream handlers can
     * surface the failure to the client.
     */
    private static final class ClosingInputStream extends LargeTransferInputStream {

        private final TempFile tempFile;
        private boolean closed;

        ClosingInputStream(InputStream delegate, TempFile tempFile) {
            super(delegate);
            this.tempFile = tempFile;
        }

        @Override
        public int read() throws IOException {
            try {
                return super.read();
            } catch (IOException e) {
                log.error(
                        "Failed to read temp response body {} while streaming to client",
                        tempFile.getAbsolutePath(),
                        e);
                throw e;
            }
        }

        @Override
        public int read(byte[] b, int off, int len) throws IOException {
            try {
                return super.read(b, off, len);
            } catch (IOException e) {
                log.error(
                        "Failed to read temp response body {} while streaming to client",
                        tempFile.getAbsolutePath(),
                        e);
                throw e;
            }
        }

        @Override
        public void close() throws IOException {
            if (closed) {
                return;
            }
            closed = true;
            try {
                super.close();
            } finally {
                try {
                    tempFile.close();
                } catch (Exception closeEx) {
                    log.warn(
                            "Failed to clean up temp file {} after streaming response",
                            tempFile.getAbsolutePath(),
                            closeEx);
                }
            }
        }
    }
}
