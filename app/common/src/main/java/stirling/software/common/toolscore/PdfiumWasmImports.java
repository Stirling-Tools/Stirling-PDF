package stirling.software.common.toolscore;

import static com.dylibso.chicory.wasm.types.ValType.F32;
import static com.dylibso.chicory.wasm.types.ValType.F64;
import static com.dylibso.chicory.wasm.types.ValType.I32;
import static java.lang.foreign.ValueLayout.ADDRESS;
import static java.lang.foreign.ValueLayout.JAVA_BYTE;
import static java.lang.foreign.ValueLayout.JAVA_DOUBLE;
import static java.lang.foreign.ValueLayout.JAVA_FLOAT;
import static java.lang.foreign.ValueLayout.JAVA_INT;

import java.lang.foreign.FunctionDescriptor;
import java.lang.foreign.Linker;
import java.lang.foreign.MemoryLayout;
import java.lang.foreign.MemorySegment;
import java.lang.invoke.MethodHandle;
import java.lang.invoke.MethodHandles;
import java.lang.invoke.MethodType;
import java.util.List;
import java.util.function.Supplier;

import com.dylibso.chicory.runtime.HostFunction;
import com.dylibso.chicory.runtime.Instance;
import com.dylibso.chicory.runtime.WasmFunctionHandle;
import com.dylibso.chicory.wasm.types.FunctionType;
import com.dylibso.chicory.wasm.types.ValType;
import com.dylibso.chicory.wasm.types.Value;

import stirling.software.jpdfium.panama.Symbols;

/**
 * A tools-core wasm module's imports, bound to jpdfium's native PDFium: the {@code pdfium}
 * functions it declares, and the {@code host} functions that move bytes between its memory and
 * PDFium's, as the editor's rustToolsModule.ts provides them in the browser.
 *
 * <p>Hazard: each {@code pdfium} binding must match the function's declaration in {@code
 * tools-core/pdfium/src/ffi.rs} as wasm32 compiles it, and PDFium's public header natively. Only
 * the functions the classifier imports are bound; a module importing any other fails to load,
 * naming it.
 *
 * <p>PDFium is called unguarded: {@link WasmToolsModule#run} already holds jpdfium's lock for the
 * whole call, as the native library's calls do.
 */
final class PdfiumWasmImports {

    private static final MemoryLayout C_ULONG =
            Linker.nativeLinker().canonicalLayouts().get("long");
    private static final long[] NO_RESULT = null;

    private final Supplier<WasmToolsModule.Call> call;

    PdfiumWasmImports(Supplier<WasmToolsModule.Call> call) {
        this.call = call;
    }

    @FunctionalInterface
    private interface Binding {
        long[] apply(MethodHandle function, PdfiumAddressSpace addresses, long[] args)
                throws Throwable;
    }

    List<HostFunction> functions() {
        return List.of(
                pdfium(
                        "FPDF_GetPageCount",
                        type(List.of(I32), I32),
                        FunctionDescriptor.of(JAVA_INT, ADDRESS),
                        (f, a, args) -> i32((int) f.invokeExact(handle(a, args[0])))),
                pdfium(
                        "FPDF_LoadPage",
                        type(List.of(I32, I32), I32),
                        FunctionDescriptor.of(ADDRESS, ADDRESS, JAVA_INT),
                        (f, a, args) ->
                                handleResult(
                                        a,
                                        (MemorySegment)
                                                f.invokeExact(handle(a, args[0]), (int) args[1]))),
                pdfium(
                        "FPDF_ClosePage",
                        type(List.of(I32), null),
                        FunctionDescriptor.ofVoid(ADDRESS),
                        (f, a, args) -> {
                            f.invokeExact(handle(a, args[0]));
                            return NO_RESULT;
                        }),
                pdfium(
                        "FPDF_GetPageHeightF",
                        type(List.of(I32), F32),
                        FunctionDescriptor.of(JAVA_FLOAT, ADDRESS),
                        (f, a, args) ->
                                new long[] {
                                    Value.floatToLong((float) f.invokeExact(handle(a, args[0])))
                                }),
                pdfium(
                        "FPDFText_LoadPage",
                        type(List.of(I32), I32),
                        FunctionDescriptor.of(ADDRESS, ADDRESS),
                        (f, a, args) ->
                                handleResult(a, (MemorySegment) f.invokeExact(handle(a, args[0])))),
                pdfium(
                        "FPDFText_ClosePage",
                        type(List.of(I32), null),
                        FunctionDescriptor.ofVoid(ADDRESS),
                        (f, a, args) -> {
                            f.invokeExact(handle(a, args[0]));
                            return NO_RESULT;
                        }),
                pdfium(
                        "FPDFText_CountChars",
                        type(List.of(I32), I32),
                        FunctionDescriptor.of(JAVA_INT, ADDRESS),
                        (f, a, args) -> i32((int) f.invokeExact(handle(a, args[0])))),
                pdfium(
                        "FPDFText_GetText",
                        type(List.of(I32, I32, I32, I32), I32),
                        FunctionDescriptor.of(JAVA_INT, ADDRESS, JAVA_INT, JAVA_INT, ADDRESS),
                        (f, a, args) -> {
                            int count = (int) args[2];
                            // UTF-16 units plus a terminator.
                            long written = (Math.max(count, 0) + 1L) * 2;
                            return i32(
                                    (int)
                                            f.invokeExact(
                                                    handle(a, args[0]),
                                                    (int) args[1],
                                                    count,
                                                    buffer(a, args[3], written)));
                        }),
                pdfium(
                        "FPDFText_GetUnicode",
                        type(List.of(I32, I32), I32),
                        FunctionDescriptor.of(JAVA_INT, ADDRESS, JAVA_INT),
                        (f, a, args) ->
                                i32((int) f.invokeExact(handle(a, args[0]), (int) args[1]))),
                pdfium(
                        "FPDFText_GetFontSize",
                        type(List.of(I32, I32), F64),
                        FunctionDescriptor.of(JAVA_DOUBLE, ADDRESS, JAVA_INT),
                        (f, a, args) ->
                                new long[] {
                                    Value.doubleToLong(
                                            (double)
                                                    f.invokeExact(
                                                            handle(a, args[0]), (int) args[1]))
                                }),
                pdfium(
                        "FPDFText_GetCharOrigin",
                        type(List.of(I32, I32, I32, I32), I32),
                        FunctionDescriptor.of(JAVA_INT, ADDRESS, JAVA_INT, ADDRESS, ADDRESS),
                        (f, a, args) ->
                                i32(
                                        (int)
                                                f.invokeExact(
                                                        handle(a, args[0]),
                                                        (int) args[1],
                                                        buffer(a, args[2], Double.BYTES),
                                                        buffer(a, args[3], Double.BYTES)))),
                pdfium(
                        "FPDF_GetMetaText",
                        type(List.of(I32, I32, I32, I32), I32),
                        FunctionDescriptor.of(C_ULONG, ADDRESS, ADDRESS, ADDRESS, C_ULONG),
                        MethodType.methodType(
                                long.class,
                                MemorySegment.class,
                                MemorySegment.class,
                                MemorySegment.class,
                                long.class),
                        (f, a, args) -> {
                            long length = Integer.toUnsignedLong((int) args[3]);
                            MemorySegment out =
                                    length == 0 && args[2] == 0
                                            ? MemorySegment.NULL
                                            : buffer(a, args[2], length);
                            return i32(
                                    (int)
                                            (long)
                                                    f.invokeExact(
                                                            handle(a, args[0]),
                                                            string(a, args[1]),
                                                            out,
                                                            length));
                        }),
                pdfium(
                        "EPDF_SetMetaText",
                        type(List.of(I32, I32, I32), I32),
                        FunctionDescriptor.of(JAVA_INT, ADDRESS, ADDRESS, ADDRESS),
                        (f, a, args) ->
                                i32(
                                        (int)
                                                f.invokeExact(
                                                        handle(a, args[0]),
                                                        string(a, args[1]),
                                                        string(a, args[2])))),
                host(
                        "pdfium_alloc",
                        type(List.of(I32), I32),
                        (instance, args) -> {
                            WasmToolsModule.Call current = call.get();
                            long size = Math.max(Integer.toUnsignedLong((int) args[0]), 1);
                            // Freed when the call's arena closes; pdfium_free only retires the
                            // address, so a stale one cannot reach memory reused since.
                            MemorySegment memory = current.arena().allocate(size, Double.BYTES);
                            return i32(current.addresses().buffer(memory.address(), size));
                        }),
                host(
                        "pdfium_free",
                        type(List.of(I32), null),
                        (instance, args) -> {
                            call.get().addresses().release((int) args[0]);
                            return NO_RESULT;
                        }),
                host(
                        "copy_from_pdfium",
                        type(List.of(I32, I32, I32), null),
                        (instance, args) -> {
                            int length = (int) args[2];
                            MemorySegment source =
                                    MemorySegment.ofAddress(
                                                    call.get()
                                                            .addresses()
                                                            .nativeBuffer((int) args[0], length))
                                            .reinterpret(length);
                            instance.memory().write((int) args[1], source.toArray(JAVA_BYTE));
                            return NO_RESULT;
                        }),
                host(
                        "copy_to_pdfium",
                        type(List.of(I32, I32, I32), null),
                        (instance, args) -> {
                            int length = (int) args[2];
                            byte[] bytes = instance.memory().readBytes((int) args[0], length);
                            MemorySegment.ofAddress(
                                            call.get()
                                                    .addresses()
                                                    .nativeBuffer((int) args[1], length))
                                    .reinterpret(length)
                                    .copyFrom(MemorySegment.ofArray(bytes));
                            return NO_RESULT;
                        }));
    }

    private HostFunction pdfium(
            String name, FunctionType type, FunctionDescriptor descriptor, Binding binding) {
        return pdfium(name, type, descriptor, null, binding);
    }

    /** {@code exactType}, when given, is what {@code binding} invokes the downcall as. */
    private HostFunction pdfium(
            String name,
            FunctionType type,
            FunctionDescriptor descriptor,
            MethodType exactType,
            Binding binding) {
        MethodHandle downcall = Symbols.downcallUnguarded(name, descriptor);
        MethodHandle function =
                exactType == null
                        ? downcall
                        : MethodHandles.explicitCastArguments(downcall, exactType);
        return new HostFunction(
                "pdfium",
                name,
                type,
                (Instance instance, long... args) -> {
                    try {
                        return binding.apply(function, call.get().addresses(), args);
                    } catch (RuntimeException | Error e) {
                        throw e;
                    } catch (Throwable t) {
                        throw new IllegalStateException(t);
                    }
                });
    }

    private static HostFunction host(String name, FunctionType type, WasmFunctionHandle body) {
        return new HostFunction("host", name, type, body);
    }

    private static FunctionType type(List<ValType> params, ValType result) {
        return FunctionType.of(params, result == null ? List.of() : List.of(result));
    }

    private static long[] i32(int value) {
        return new long[] {value};
    }

    private static MemorySegment handle(PdfiumAddressSpace addresses, long arg) {
        return MemorySegment.ofAddress(addresses.nativeHandle((int) arg));
    }

    private static long[] handleResult(PdfiumAddressSpace addresses, MemorySegment handle) {
        return i32(addresses.handle(handle.address()));
    }

    private static MemorySegment buffer(PdfiumAddressSpace addresses, long arg, long length) {
        return MemorySegment.ofAddress(addresses.nativeBuffer((int) arg, length));
    }

    /** A nul-terminated string PDFium reads; checked only for starting inside a buffer. */
    private static MemorySegment string(PdfiumAddressSpace addresses, long arg) {
        return buffer(addresses, arg, 1);
    }
}
