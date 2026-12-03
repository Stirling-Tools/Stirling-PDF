package stirling.software.common.toolscore;

import java.util.HashMap;
import java.util.Map;
import java.util.TreeMap;

/**
 * Stand-in 32-bit addresses for native PDFium memory, which a wasm32 module cannot hold. The module
 * treats them as it treats EmbedPDF's PDFium addresses in the browser: it passes them back, offsets
 * a buffer's address, and copies through the host, never dereferencing one.
 *
 * <p>Every address the module passes back is checked against what it was given, so a module cannot
 * reach native memory it was not handed: a handle must be one PDFium returned, and a buffer access
 * must stay inside one allocation. Lives for one call into the module, so handles do not outlive
 * the documents they came from.
 */
final class PdfiumAddressSpace {

    // Above zero, which stays the null address.
    private static final long FIRST = 0x1_0000L;
    private static final long END = 0x1_0000_0000L;
    private static final long ALIGNMENT = 16;

    private record Region(long nativeAddress, long size, boolean handle) {}

    private final TreeMap<Long, Region> regions = new TreeMap<>();
    private final Map<Long, Integer> handles = new HashMap<>();
    private long next = FIRST;

    /** The stand-in for the PDFium handle at {@code nativeAddress}, the same each time. */
    int handle(long nativeAddress) {
        if (nativeAddress == 0) {
            return 0;
        }
        return handles.computeIfAbsent(nativeAddress, address -> reserve(address, 1, true));
    }

    /** The stand-in for a {@code size}-byte buffer at {@code nativeAddress}. */
    int buffer(long nativeAddress, long size) {
        return reserve(nativeAddress, size, false);
    }

    void release(int buffer) {
        Region region = regions.get(Integer.toUnsignedLong(buffer));
        if (region != null && !region.handle()) {
            regions.remove(Integer.toUnsignedLong(buffer));
        }
    }

    /**
     * The native handle {@code address} stands for, or 0 for null.
     *
     * @throws IllegalArgumentException if it is not a handle PDFium returned in this call
     */
    long nativeHandle(int address) {
        if (address == 0) {
            return 0;
        }
        Region region = regions.get(Integer.toUnsignedLong(address));
        if (region == null || !region.handle()) {
            throw new IllegalArgumentException(
                    "0x" + Integer.toHexString(address) + " is not a PDFium handle");
        }
        return region.nativeAddress();
    }

    /**
     * The native address of {@code length} bytes at {@code address}.
     *
     * @throws IllegalArgumentException if they are not all inside one buffer of this call
     */
    long nativeBuffer(int address, long length) {
        long wasm = Integer.toUnsignedLong(address);
        Map.Entry<Long, Region> entry = regions.floorEntry(wasm);
        if (entry != null && !entry.getValue().handle()) {
            long offset = wasm - entry.getKey();
            Region region = entry.getValue();
            if (length >= 0 && offset + length <= region.size()) {
                return region.nativeAddress() + offset;
            }
        }
        throw new IllegalArgumentException(
                length
                        + " bytes at 0x"
                        + Integer.toHexString(address)
                        + " are not inside a PDFium buffer");
    }

    private int reserve(long nativeAddress, long size, boolean handle) {
        long base = next;
        long end = base + Math.ceilDiv(Math.max(size, 1), ALIGNMENT) * ALIGNMENT;
        if (end > END) {
            throw new IllegalStateException("The module's PDFium addresses are exhausted");
        }
        next = end;
        regions.put(base, new Region(nativeAddress, size, handle));
        return (int) base;
    }
}
