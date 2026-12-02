package stirling.software.SPDF.service.windows;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;

import org.junit.jupiter.api.Test;

class SmartCardReadersTest {

    @Test
    void splitsTheReaderMultiString() {
        assertEquals(
                List.of("Yubico YubiKey OTP+FIDO+CCID 0", "Identiv uTrust 3700 F CL Reader 0"),
                SmartCardReaders.splitMultiString(
                        "Yubico YubiKey OTP+FIDO+CCID 0\0Identiv uTrust 3700 F CL Reader 0\0\0"));
        assertEquals(List.of(), SmartCardReaders.splitMultiString("\0"));
    }

    @Test
    void eventStateCarriesPresenceAndTheEventCount() {
        int present = 0x20 | 0x2 | (3 << 16);
        assertTrue(SmartCardReaders.cardPresent(present));
        assertEquals(3, SmartCardReaders.eventCount(present));
        int empty = 0x10 | 0x2 | (4 << 16);
        assertFalse(SmartCardReaders.cardPresent(empty));
        assertEquals(4, SmartCardReaders.eventCount(empty));
    }

    @Test
    void stoppedServiceAndNoReadersMeanNoReaders() {
        assertTrue(SmartCardReaders.meansNoReaders(0x8010002E));
        assertTrue(SmartCardReaders.meansNoReaders(0x8010001D));
        assertTrue(SmartCardReaders.meansNoReaders(0x8010001E));
        assertFalse(SmartCardReaders.meansNoReaders(0));
        assertFalse(SmartCardReaders.meansNoReaders(0x80100009));
    }
}
