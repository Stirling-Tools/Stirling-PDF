package stirling.software.SPDF.service.pkcs11;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.ArrayDeque;
import java.util.Deque;
import java.util.List;

import org.junit.jupiter.api.Test;

/**
 * Guards the JDK-internal PKCS#11 wrapper this reader binds by reflection: a JDK that renames a
 * member, or a test or launch config that stops exporting the package, fails here instead of
 * silently sending every user to PIN-first.
 */
class JdkPkcs11ModuleTest {

    private static final long CKR_ATTRIBUTE_SENSITIVE = 0x11L;
    private static final long CKR_ATTRIBUTE_TYPE_INVALID = 0x12L;
    private static final long CKR_DEVICE_ERROR = 0x30L;
    private static final long CKR_SESSION_HANDLE_INVALID = 0xB3L;

    @Test
    void wrapperIsExportedAndHasEveryMemberWeBind() {
        assertTrue(
                JdkPkcs11Module.available(),
                "sun.security.pkcs11.wrapper is not reachable: check --add-exports in build.gradle"
                        + " and Add-Exports in app/core/build.gradle");
    }

    @Test
    void aShortBatchDoesNotEndTheSearch() throws Exception {
        Deque<long[]> batches =
                new ArrayDeque<>(List.of(new long[] {1}, new long[] {2, 3}, new long[0]));
        assertEquals(List.of(1L, 2L, 3L), JdkPkcs11Module.drain(batches::pop));
        assertTrue(batches.isEmpty());
    }

    // The wrapper's exception, built reflectively: javac's --release keeps its package unexported.
    private static Exception pkcs11Failure(long returnValue) throws Exception {
        return (Exception)
                Class.forName("sun.security.pkcs11.wrapper.PKCS11Exception")
                        .getConstructor(long.class, String.class)
                        .newInstance(returnValue, null);
    }

    @Test
    void aMissingOrSensitiveAttributeReadsAsAbsent() throws Exception {
        Exception typeInvalid = pkcs11Failure(CKR_ATTRIBUTE_TYPE_INVALID);
        Exception sensitive = pkcs11Failure(CKR_ATTRIBUTE_SENSITIVE);
        assertFalse(
                JdkPkcs11Module.readUnlessUnavailable(
                        () -> {
                            throw typeInvalid;
                        }));
        assertFalse(
                JdkPkcs11Module.readUnlessUnavailable(
                        () -> {
                            throw sensitive;
                        }));
        assertTrue(JdkPkcs11Module.readUnlessUnavailable(() -> {}));
    }

    @Test
    void aDeviceOrSessionFailureIsNotAnAbsentAttribute() throws Exception {
        for (long returnValue : new long[] {CKR_DEVICE_ERROR, CKR_SESSION_HANDLE_INVALID}) {
            Exception failure = pkcs11Failure(returnValue);
            assertSame(
                    failure,
                    assertThrows(
                            Exception.class,
                            () ->
                                    JdkPkcs11Module.readUnlessUnavailable(
                                            () -> {
                                                throw failure;
                                            })));
        }
        IllegalStateException other = new IllegalStateException("CKR_ATTRIBUTE_TYPE_INVALID");
        assertSame(
                other,
                assertThrows(
                        IllegalStateException.class,
                        () ->
                                JdkPkcs11Module.readUnlessUnavailable(
                                        () -> {
                                            throw other;
                                        })));
    }
}
