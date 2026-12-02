package stirling.software.SPDF.service.windows;

import static java.lang.foreign.ValueLayout.ADDRESS;
import static java.lang.foreign.ValueLayout.JAVA_CHAR;
import static java.lang.foreign.ValueLayout.JAVA_INT;
import static java.lang.foreign.ValueLayout.JAVA_LONG;

import java.lang.foreign.Arena;
import java.lang.foreign.FunctionDescriptor;
import java.lang.foreign.Linker;
import java.lang.foreign.MemorySegment;
import java.lang.foreign.SymbolLookup;
import java.lang.invoke.MethodHandle;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * The PC/SC readers Windows sees and whether each holds a card, read through winscard with a zero
 * timeout: never blocks, never connects to a card. {@code java.smartcardio} would do the same but
 * is not in the desktop runtime's module list.
 */
public final class SmartCardReaders {

    /** One reader. {@code events} counts insertions and removals, so a quick swap still shows. */
    public record Reader(String name, boolean cardPresent, int events) {}

    private static final int SCARD_SCOPE_USER = 0;
    private static final int SCARD_STATE_PRESENT = 0x20;
    private static final int SCARD_E_NO_SERVICE = 0x8010001D;
    private static final int SCARD_E_SERVICE_STOPPED = 0x8010001E;
    private static final int SCARD_E_NO_READERS_AVAILABLE = 0x8010002E;

    // SCARD_READERSTATEW on 64-bit Windows: szReader, pvUserData, dwCurrentState, dwEventState,
    // cbAtr, rgbAtr[36], padded to 8.
    private static final long STATE_READER = 0;
    private static final long STATE_EVENT = 20;
    private static final long STATE_SIZE = 64;

    private static volatile SmartCardReaders instance;
    private static volatile boolean loadFailed;

    private final MethodHandle establishContext;
    private final MethodHandle listReaders;
    private final MethodHandle getStatusChange;
    private final MethodHandle releaseContext;

    private SmartCardReaders() {
        Linker linker = Linker.nativeLinker();
        SymbolLookup winscard = SymbolLookup.libraryLookup("winscard.dll", Arena.global());
        establishContext =
                linker.downcallHandle(
                        winscard.findOrThrow("SCardEstablishContext"),
                        FunctionDescriptor.of(JAVA_INT, JAVA_INT, ADDRESS, ADDRESS, ADDRESS));
        listReaders =
                linker.downcallHandle(
                        winscard.findOrThrow("SCardListReadersW"),
                        FunctionDescriptor.of(JAVA_INT, JAVA_LONG, ADDRESS, ADDRESS, ADDRESS));
        getStatusChange =
                linker.downcallHandle(
                        winscard.findOrThrow("SCardGetStatusChangeW"),
                        FunctionDescriptor.of(JAVA_INT, JAVA_LONG, JAVA_INT, ADDRESS, JAVA_INT));
        releaseContext =
                linker.downcallHandle(
                        winscard.findOrThrow("SCardReleaseContext"),
                        FunctionDescriptor.of(JAVA_INT, JAVA_LONG));
    }

    /** The bindings, or {@code null} when not on Windows or winscard cannot be bound. */
    public static SmartCardReaders get() {
        if (!System.getProperty("os.name", "").toLowerCase(Locale.ROOT).contains("win")) {
            return null;
        }
        SmartCardReaders bound = instance;
        if (bound != null || loadFailed) {
            return bound;
        }
        synchronized (SmartCardReaders.class) {
            if (instance == null && !loadFailed) {
                try {
                    instance = new SmartCardReaders();
                } catch (Throwable t) {
                    loadFailed = true;
                }
            }
            return instance;
        }
    }

    /**
     * Every reader and its card state. Windows stops the smart card service while no reader is
     * attached, so a stopped service reads as no readers rather than a failure.
     *
     * @throws IllegalStateException when PC/SC answers with any other error
     */
    public List<Reader> readers() throws Throwable {
        try (Arena arena = Arena.ofConfined()) {
            MemorySegment contextOut = arena.allocate(JAVA_LONG);
            int status =
                    (int)
                            establishContext.invokeExact(
                                    SCARD_SCOPE_USER,
                                    MemorySegment.NULL,
                                    MemorySegment.NULL,
                                    contextOut);
            if (meansNoReaders(status)) {
                return List.of();
            }
            check(status, "SCardEstablishContext");
            long context = contextOut.get(JAVA_LONG, 0);
            try {
                List<String> names = readerNames(arena, context);
                return names.isEmpty() ? List.of() : states(arena, context, names);
            } finally {
                int ignored = (int) releaseContext.invokeExact(context);
            }
        }
    }

    private List<String> readerNames(Arena arena, long context) throws Throwable {
        MemorySegment length = arena.allocate(JAVA_INT);
        int status =
                (int)
                        listReaders.invokeExact(
                                context, MemorySegment.NULL, MemorySegment.NULL, length);
        if (meansNoReaders(status)) {
            return List.of();
        }
        check(status, "SCardListReadersW");
        MemorySegment buffer = arena.allocate(JAVA_CHAR, length.get(JAVA_INT, 0));
        status = (int) listReaders.invokeExact(context, MemorySegment.NULL, buffer, length);
        if (meansNoReaders(status)) {
            return List.of();
        }
        check(status, "SCardListReadersW");
        return splitMultiString(new String(buffer.toArray(JAVA_CHAR), 0, length.get(JAVA_INT, 0)));
    }

    private List<Reader> states(Arena arena, long context, List<String> names) throws Throwable {
        MemorySegment states = arena.allocate(STATE_SIZE * names.size(), 8);
        for (int i = 0; i < names.size(); i++) {
            states.set(
                    ADDRESS,
                    i * STATE_SIZE + STATE_READER,
                    arena.allocateFrom(names.get(i), StandardCharsets.UTF_16LE));
        }
        // dwCurrentState SCARD_STATE_UNAWARE (zeroed) with a zero timeout returns at once.
        int status = (int) getStatusChange.invokeExact(context, 0, states, names.size());
        check(status, "SCardGetStatusChangeW");
        List<Reader> readers = new ArrayList<>();
        for (int i = 0; i < names.size(); i++) {
            int eventState = states.get(JAVA_INT, i * STATE_SIZE + STATE_EVENT);
            readers.add(new Reader(names.get(i), cardPresent(eventState), eventCount(eventState)));
        }
        return readers;
    }

    /** Splits a REG_MULTI_SZ-style list: names separated by NUL, ended by an empty one. */
    static List<String> splitMultiString(String multi) {
        List<String> names = new ArrayList<>();
        for (String name : multi.split("\0")) {
            if (!name.isEmpty()) {
                names.add(name);
            }
        }
        return names;
    }

    static boolean cardPresent(int eventState) {
        return (eventState & SCARD_STATE_PRESENT) != 0;
    }

    /**
     * The high word of {@code dwEventState}: the reader's count of card events (Microsoft Learn).
     */
    static int eventCount(int eventState) {
        return eventState >>> 16;
    }

    static boolean meansNoReaders(int status) {
        return status == SCARD_E_NO_READERS_AVAILABLE
                || status == SCARD_E_NO_SERVICE
                || status == SCARD_E_SERVICE_STOPPED;
    }

    private static void check(int status, String call) {
        if (status != 0) {
            throw new IllegalStateException(String.format("%s failed: 0x%08X", call, status));
        }
    }
}
