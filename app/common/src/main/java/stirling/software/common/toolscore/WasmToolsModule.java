package stirling.software.common.toolscore;

import java.io.IOException;
import java.io.InputStream;
import java.lang.foreign.Arena;
import java.lang.foreign.MemorySegment;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Function;
import java.util.stream.Collectors;

import com.dylibso.chicory.compiler.MachineFactoryCompiler;
import com.dylibso.chicory.runtime.HostFunction;
import com.dylibso.chicory.runtime.ImportValues;
import com.dylibso.chicory.runtime.Instance;
import com.dylibso.chicory.runtime.Machine;
import com.dylibso.chicory.wasm.Parser;
import com.dylibso.chicory.wasm.WasmModule;

import lombok.extern.slf4j.Slf4j;

import stirling.software.jpdfium.panama.PdfiumRuntime;

/**
 * A tools-core library's wasm module, the one the editor runs, loaded on the JVM through Chicory
 * and bound to jpdfium's PDFium. The same code against the same PDFium as {@link RustToolsLibrary},
 * so the two measure what running it as wasm costs.
 *
 * <p>The module's PDFium addresses are 32-bit stand-ins ({@link PdfiumAddressSpace}) checked on
 * every use, and a crash in it is a Java exception, not a dead JVM.
 *
 * <p>Follows the native library's convention: a call returns 0, leaving any result as JSON, or
 * fails, leaving a message. {@link #run} makes calls inside jpdfium's {@link PdfiumRuntime} domain,
 * which also serialises use of the module's one instance. Modules compile to JVM bytecode on first
 * use and stay loaded; one not bundled is empty for the life of the process.
 */
@Slf4j
public final class WasmToolsModule {

    // Hazard: gradle/tools-core-native.gradle bundles modules under this path.
    private static final String RESOURCE_DIR = "tools-core/wasm/";

    private static final Map<String, Optional<WasmToolsModule>> LOADED = new ConcurrentHashMap<>();

    private final WasmModule module;
    private final Function<Instance, Machine> machine;
    private final ImportValues imports;

    // Both guarded by PdfiumRuntime. The instance is dropped after a call that threw, which may
    // have left its memory part-way through a change.
    private Instance instance;
    private Call current;

    /** One call into the module, made inside {@link #run}. */
    @FunctionalInterface
    public interface WasmCall {
        /** Makes the call through {@code call} and returns the module's status. */
        int call(Call call);
    }

    /** What a {@link WasmCall} passes to the module. Valid only during that call. */
    public final class Call {
        private final Instance instance;
        private final Arena arena;
        private final PdfiumAddressSpace addresses = new PdfiumAddressSpace();
        private final List<int[]> allocations = new ArrayList<>();

        private Call(Instance instance, Arena arena) {
            this.instance = instance;
            this.arena = arena;
        }

        /** The module's handle for {@code document}, a document jpdfium opened. */
        public int document(MemorySegment document) {
            return addresses.handle(document.address());
        }

        /** Copies {@code bytes} into the module's memory until the call ends, returning where. */
        public int bytes(byte[] bytes) {
            int address = (int) instance.export("stirling_alloc").apply(bytes.length)[0];
            allocations.add(new int[] {address, bytes.length});
            instance.memory().write(address, bytes);
            return address;
        }

        /** Calls the export {@code name}, returning its status. */
        public int invoke(String name, long... args) {
            return (int) instance.export(name).apply(args)[0];
        }

        PdfiumAddressSpace addresses() {
            return addresses;
        }

        Arena arena() {
            return arena;
        }

        private String text(String export) {
            int address = (int) instance.export(export).apply()[0];
            return instance.memory().readCString(address, StandardCharsets.UTF_8);
        }

        private void freeBytes() {
            for (int[] allocation : allocations) {
                instance.export("stirling_free").apply(allocation[0], allocation[1]);
            }
        }
    }

    private WasmToolsModule(WasmModule module) {
        this.module = module;
        this.machine = MachineFactoryCompiler.compile(module);
        List<HostFunction> bound = new PdfiumWasmImports(this::current).functions();
        Set<String> available =
                bound.stream()
                        .map(function -> function.module() + "." + function.name())
                        .collect(Collectors.toSet());
        List<String> missing =
                module.importSection().stream()
                        .map(declared -> declared.module() + "." + declared.name())
                        .filter(name -> !available.contains(name))
                        .toList();
        if (!missing.isEmpty()) {
            throw new IllegalStateException("No JVM binding for the module's imports " + missing);
        }
        this.imports =
                ImportValues.builder().addFunction(bound.toArray(HostFunction[]::new)).build();
    }

    /**
     * The module built from the cargo package {@code name} (with {@code -} as {@code _}), or empty
     * when it is not bundled or failed to load.
     */
    public static Optional<WasmToolsModule> named(String name) {
        return LOADED.computeIfAbsent(name, WasmToolsModule::loadOrEmpty);
    }

    /**
     * Makes {@code call} under the PDFium lock and returns the module's result.
     *
     * @return the result JSON, or an empty string from a call that sets none
     * @throws IllegalStateException with the module's message if {@code call} fails
     */
    public String run(WasmCall call) {
        return PdfiumRuntime.execute(
                () -> {
                    try (Arena arena = Arena.ofConfined()) {
                        Call made = new Call(instance(), arena);
                        current = made;
                        int status;
                        try {
                            status = call.call(made);
                            made.freeBytes();
                        } catch (RuntimeException | Error e) {
                            instance = null;
                            throw e;
                        } finally {
                            current = null;
                        }
                        if (status != 0) {
                            throw new IllegalStateException(made.text("stirling_last_error"));
                        }
                        return made.text("stirling_last_result");
                    }
                });
    }

    private Instance instance() {
        if (instance == null) {
            instance =
                    Instance.builder(module)
                            .withImportValues(imports)
                            .withMachineFactory(machine)
                            .build();
        }
        return instance;
    }

    private Call current() {
        if (current == null) {
            throw new IllegalStateException("The module called its host outside a call");
        }
        return current;
    }

    private static Optional<WasmToolsModule> loadOrEmpty(String name) {
        try {
            return load(name);
        } catch (IOException | RuntimeException | LinkageError e) {
            log.warn("Rust tools wasm module {} failed to load; it is unavailable", name, e);
            return Optional.empty();
        }
    }

    private static Optional<WasmToolsModule> load(String name) throws IOException {
        String resource = RESOURCE_DIR + name.replace('-', '_') + ".wasm";
        try (InputStream in =
                WasmToolsModule.class.getClassLoader().getResourceAsStream(resource)) {
            if (in == null) {
                log.info("Rust tools wasm module not bundled ({})", resource);
                return Optional.empty();
            }
            WasmToolsModule loaded = new WasmToolsModule(Parser.parse(in));
            // Instantiating checks the bindings' types against the module's now, not on first use.
            PdfiumRuntime.execute(loaded::instance);
            return Optional.of(loaded);
        }
    }
}
