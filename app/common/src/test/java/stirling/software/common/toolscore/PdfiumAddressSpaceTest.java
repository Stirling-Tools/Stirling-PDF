package stirling.software.common.toolscore;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.Test;

class PdfiumAddressSpaceTest {

    private final PdfiumAddressSpace addresses = new PdfiumAddressSpace();

    @Test
    void givesAHandleTheSameStandInEachTime() {
        int handle = addresses.handle(0x7f00_1234_5678L);

        assertThat(addresses.handle(0x7f00_1234_5678L)).isEqualTo(handle);
        assertThat(addresses.nativeHandle(handle)).isEqualTo(0x7f00_1234_5678L);
    }

    @Test
    void keepsNullAsZero() {
        assertThat(addresses.handle(0)).isZero();
        assertThat(addresses.nativeHandle(0)).isZero();
    }

    @Test
    void resolvesAnOffsetInsideABuffer() {
        int buffer = addresses.buffer(0x5000_0000L, 16);

        assertThat(addresses.nativeBuffer(buffer + 8, 8)).isEqualTo(0x5000_0008L);
    }

    @Test
    void refusesAnAccessThatRunsPastItsBuffer() {
        int buffer = addresses.buffer(0x5000_0000L, 16);
        addresses.buffer(0x6000_0000L, 16);

        assertThatThrownBy(() -> addresses.nativeBuffer(buffer + 8, 9))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void refusesABufferUsedAsAHandleAndAHandleUsedAsABuffer() {
        int buffer = addresses.buffer(0x5000_0000L, 16);
        int handle = addresses.handle(0x6000_0000L);

        assertThatThrownBy(() -> addresses.nativeHandle(buffer))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> addresses.nativeBuffer(handle, 0))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void refusesABufferOnceReleased() {
        int buffer = addresses.buffer(0x5000_0000L, 16);

        addresses.release(buffer);

        assertThatThrownBy(() -> addresses.nativeBuffer(buffer, 1))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
