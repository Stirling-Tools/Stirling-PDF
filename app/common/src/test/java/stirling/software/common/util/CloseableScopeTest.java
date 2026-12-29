package stirling.software.common.util;

import static org.junit.jupiter.api.Assertions.*;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;

import org.junit.jupiter.api.Test;

class CloseableScopeTest {

    @Test
    void closesRemainingResourcesInLifoOrderWhenNotTransferred() throws IOException {
        List<String> closed = new ArrayList<>();
        try (CloseableScope scope = new CloseableScope()) {
            scope.own(() -> closed.add("first"));
            scope.own(() -> closed.add("second"));
        }
        assertEquals(List.of("second", "first"), closed);
    }

    @Test
    void transferSkipsClose() throws IOException {
        List<String> closed = new ArrayList<>();
        String result;
        try (CloseableScope scope = new CloseableScope()) {
            scope.own(() -> closed.add("first"));
            result = scope.transfer("ok");
        }
        assertEquals("ok", result);
        assertTrue(closed.isEmpty());
    }

    @Test
    void releaseReturnsLifoOrderAndClearsScope() throws Exception {
        List<String> closed = new ArrayList<>();
        AutoCloseable[] released;
        try (CloseableScope scope = new CloseableScope()) {
            scope.own(() -> closed.add("first"));
            scope.own(() -> closed.add("second"));
            released = scope.release();
        }
        assertTrue(closed.isEmpty());
        for (AutoCloseable c : released) {
            c.close();
        }
        assertEquals(List.of("second", "first"), closed);
    }

    @Test
    void releaseExcludingOmitsPrimaryResource() throws Exception {
        List<String> closed = new ArrayList<>();
        AutoCloseable primary = () -> closed.add("primary");
        AutoCloseable secondary = () -> closed.add("secondary");
        AutoCloseable[] extra;
        try (CloseableScope scope = new CloseableScope()) {
            scope.own(secondary);
            scope.own(primary);
            extra = scope.releaseExcluding(primary);
        }
        assertTrue(closed.isEmpty());
        assertEquals(1, extra.length);
        extra[0].close();
        assertEquals(List.of("secondary"), closed);
    }

    @Test
    void closeSuppressesSecondaryFailures() {
        IOException thrown =
                assertThrows(
                        IOException.class,
                        () -> {
                            try (CloseableScope scope = new CloseableScope()) {
                                scope.own(
                                        () -> {
                                            throw new IOException("first");
                                        });
                                scope.own(
                                        () -> {
                                            throw new IOException("second");
                                        });
                            }
                        });
        assertEquals("second", thrown.getMessage());
        assertEquals(1, thrown.getSuppressed().length);
        assertEquals("first", thrown.getSuppressed()[0].getMessage());
    }
}
