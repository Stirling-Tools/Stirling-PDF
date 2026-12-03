package stirling.software.proprietary.classification;

import static java.lang.foreign.ValueLayout.ADDRESS;
import static java.lang.foreign.ValueLayout.JAVA_BYTE;
import static java.lang.foreign.ValueLayout.JAVA_INT;
import static java.lang.foreign.ValueLayout.JAVA_LONG;

import java.lang.foreign.Arena;
import java.lang.foreign.FunctionDescriptor;
import java.lang.foreign.MemorySegment;
import java.lang.invoke.MethodHandle;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Optional;
import java.util.function.Function;

import org.springframework.stereotype.Service;

import stirling.software.common.toolscore.RustToolsLibrary;
import stirling.software.common.toolscore.WasmToolsModule;
import stirling.software.jpdfium.PdfDocument;

/**
 * The rule-based classifier in {@code tools-core/proprietary/classify}, built as the {@code
 * stirling-tools-proprietary} library. The editor runs the same code as wasm.
 */
@Service
public class RulesClassifier {

    private static final String LIBRARY = "stirling-tools-proprietary";
    private static final FunctionDescriptor CLASSIFY_SIGNATURE =
            FunctionDescriptor.of(JAVA_INT, ADDRESS, ADDRESS, JAVA_LONG, JAVA_INT);
    private static final int RECORD_IN_METADATA = 1;

    /**
     * {@code pdf} with the verdict stored in its metadata, and the verdict as JSON: {@code labels}
     * (ids, best first), {@code confidence}, {@code probability}, {@code score} and {@code
     * candidates} with the evidence for each. {@code classifying} is the time to open and classify
     * the document, without saving it.
     */
    public record Classified(byte[] pdf, String verdictJson, Duration classifying) {}

    public boolean isAvailable() {
        return library().isPresent();
    }

    /** Whether {@link #classifyWithWasm} can run: the wasm module is bundled and loads. */
    public boolean isWasmAvailable() {
        return WasmToolsModule.named(LIBRARY).isPresent();
    }

    /**
     * Classifies {@code pdf}, whose {@code fileName} the file-name rules read, and stores the
     * verdict in its {@code StirlingPDFClassification} metadata as the AI classify step does.
     *
     * @throws IllegalStateException if the library is not available, or reports a failure
     */
    public Classified classify(byte[] pdf, String fileName) {
        RustToolsLibrary library =
                library().orElseThrow(() -> new IllegalStateException("Rust tools not available"));
        MethodHandle classify = library.function("stirling_classify", CLASSIFY_SIGNATURE);
        byte[] name = fileName.getBytes(StandardCharsets.UTF_8);
        return classifyOpened(
                pdf,
                document -> {
                    try (Arena arena = Arena.ofConfined()) {
                        MemorySegment nameSegment = arena.allocate(Math.max(name.length, 1));
                        MemorySegment.copy(name, 0, nameSegment, JAVA_BYTE, 0, name.length);
                        return library.run(
                                () ->
                                        (int)
                                                classify.invokeExact(
                                                        document.rawHandle(),
                                                        nameSegment,
                                                        (long) name.length,
                                                        RECORD_IN_METADATA));
                    }
                });
    }

    /**
     * {@link #classify}, running the editor's wasm module on the JVM instead of the native library,
     * to measure what wasm costs on the server.
     *
     * @throws IllegalStateException if the module is not available, or reports a failure
     */
    public Classified classifyWithWasm(byte[] pdf, String fileName) {
        WasmToolsModule module =
                WasmToolsModule.named(LIBRARY)
                        .orElseThrow(
                                () -> new IllegalStateException("Rust tools wasm not available"));
        byte[] name = fileName.getBytes(StandardCharsets.UTF_8);
        return classifyOpened(
                pdf,
                document ->
                        module.run(
                                call ->
                                        call.invoke(
                                                "stirling_classify",
                                                call.document(document.rawHandle()),
                                                call.bytes(name),
                                                name.length,
                                                RECORD_IN_METADATA)));
    }

    private static Classified classifyOpened(byte[] pdf, Function<PdfDocument, String> classifier) {
        long started = System.nanoTime();
        try (PdfDocument document = PdfDocument.open(pdf)) {
            String verdict = classifier.apply(document);
            Duration classifying = Duration.ofNanos(System.nanoTime() - started);
            return new Classified(document.saveBytes(), verdict, classifying);
        }
    }

    private static Optional<RustToolsLibrary> library() {
        return RustToolsLibrary.named(LIBRARY);
    }
}
