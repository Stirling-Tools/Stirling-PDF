package stirling.software.SPDF.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;

import stirling.software.SPDF.model.api.security.HardwareKeyDevice;
import stirling.software.SPDF.model.api.security.HardwareKeyKind;

/** The device paths of the hardware signing service. */
class HardwareKeySourceTest {

    @Test
    void keychainIdentitiesAreAGenericCardOrThisComputer() {
        HardwareKeyDevice token = HardwareKeyStoreService.keychainDevice(true);
        assertEquals(HardwareKeyKind.SMART_CARD, token.kind());
        assertEquals("", token.label());
        assertTrue(token.removable());
        HardwareKeyDevice local = HardwareKeyStoreService.keychainDevice(false);
        assertEquals(HardwareKeyKind.SOFTWARE, local.kind());
        assertFalse(local.removable());
        assertNull(local.manufacturer());
    }
}
