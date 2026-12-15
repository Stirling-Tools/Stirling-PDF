package stirling.software.common.cluster.inprocess;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import java.nio.file.attribute.PosixFilePermissions;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.stream.Stream;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.DisabledOnOs;
import org.junit.jupiter.api.condition.OS;
import org.junit.jupiter.api.io.TempDir;

import stirling.software.common.cluster.FileStore;

class LocalDiskFileStoreTest {

    @Test
    void storeRetrieveSizeDeleteExistsRoundTrip(@TempDir Path dir) throws IOException {
        LocalDiskFileStore store = new LocalDiskFileStore(dir.toString());
        byte[] payload = "hello-bytes".getBytes();

        FileStore.Stored stored = store.store(new ByteArrayInputStream(payload), "x.txt");
        assertEquals(payload.length, stored.size());
        assertTrue(store.exists(stored.fileId()));
        assertEquals(payload.length, store.size(stored.fileId()));
        assertArrayEquals(payload, store.retrieveBytes(stored.fileId()));

        assertTrue(store.delete(stored.fileId()));
        assertFalse(store.exists(stored.fileId()));
    }

    @Test
    void traversalIdsAreRejected(@TempDir Path dir) {
        LocalDiskFileStore store = new LocalDiskFileStore(dir.toString());
        assertThrows(IllegalArgumentException.class, () -> store.resolve("../foo"));
        assertThrows(IllegalArgumentException.class, () -> store.resolve("a/b"));
        assertThrows(IllegalArgumentException.class, () -> store.resolve("a\\b"));
    }

    @Test
    void ownerSidecarCannotBeReadAsFileId(@TempDir Path dir) throws IOException {
        LocalDiskFileStore store = new LocalDiskFileStore(dir.toString());
        FileStore.Stored stored =
                store.store(new ByteArrayInputStream("hi".getBytes()), "f.bin", "alice");
        String sidecarId = stored.fileId() + ".owner";
        assertThrows(IllegalArgumentException.class, () -> store.resolve(sidecarId));
        assertThrows(IllegalArgumentException.class, () -> store.retrieveBytes(sidecarId));
    }

    @Test
    void ownerIsPersistedAndReturnedByGetOwner(@TempDir Path dir) throws IOException {
        LocalDiskFileStore store = new LocalDiskFileStore(dir.toString());
        FileStore.Stored stored =
                store.store(new ByteArrayInputStream("hi".getBytes()), "f.bin", "alice");
        assertEquals("alice", store.getOwner(stored.fileId()));
    }

    @Test
    void getOwnerReturnsNullWhenNoOwnerWasRecorded(@TempDir Path dir) throws IOException {
        LocalDiskFileStore store = new LocalDiskFileStore(dir.toString());
        FileStore.Stored stored =
                store.store(new ByteArrayInputStream("hi".getBytes()), "f.bin", null);
        assertNull(store.getOwner(stored.fileId()));
    }

    @Test
    void getOwnerReturnsNullForUnknownFileId(@TempDir Path dir) throws IOException {
        LocalDiskFileStore store = new LocalDiskFileStore(dir.toString());
        assertNull(store.getOwner("00000000-0000-0000-0000-000000000000"));
    }

    @Test
    void deleteRemovesOwnerSidecar(@TempDir Path dir) throws IOException {
        LocalDiskFileStore store = new LocalDiskFileStore(dir.toString());
        FileStore.Stored stored =
                store.store(new ByteArrayInputStream("hi".getBytes()), "f.bin", "alice");
        assertTrue(store.delete(stored.fileId()));
        assertFalse(Files.exists(dir.resolve(stored.fileId() + ".owner")));
        assertNull(store.getOwner(stored.fileId()));
    }

    @Test
    void deleteOlderThanRemovesOnlyOldFilesTheStoreWrote(@TempDir Path dir) throws IOException {
        LocalDiskFileStore store = new LocalDiskFileStore(dir.toString());
        byte[] payload = "hi".getBytes();
        String old = store.store(new ByteArrayInputStream(payload), "a.pdf", "alice").fileId();
        String recent = store.store(new ByteArrayInputStream(payload), "b.pdf", "alice").fileId();
        Path unrelated = Files.writeString(dir.resolve("notes.txt"), "keep");
        FileTime twoDaysAgo = FileTime.from(Instant.now().minus(Duration.ofDays(2)));
        for (Path file : List.of(dir.resolve(old), dir.resolve(old + ".owner"), unrelated)) {
            Files.setLastModifiedTime(file, twoDaysAgo);
        }

        assertEquals(1, store.deleteOlderThan(Duration.ofDays(1)));

        assertFalse(store.exists(old));
        assertNull(store.getOwner(old));
        assertTrue(store.exists(recent));
        assertEquals("alice", store.getOwner(recent));
        assertTrue(Files.exists(unrelated));
    }

    @Test
    void deleteOlderThanKeepsAnOwnerWhoseFileIsStillThere(@TempDir Path dir) throws IOException {
        LocalDiskFileStore store = new LocalDiskFileStore(dir.toString());
        FileTime twoDaysAgo = FileTime.from(Instant.now().minus(Duration.ofDays(2)));
        byte[] payload = "hi".getBytes();
        String id = store.store(new ByteArrayInputStream(payload), "a.pdf", "alice").fileId();
        Files.setLastModifiedTime(dir.resolve(id + ".owner"), twoDaysAgo);

        store.deleteOlderThan(Duration.ofDays(1));
        assertEquals("alice", store.getOwner(id));

        Files.delete(dir.resolve(id));
        store.deleteOlderThan(Duration.ofDays(1));
        assertNull(store.getOwner(id));
    }

    @Test
    void deleteOlderThanAcceptsADirectoryThatDoesNotExistYet(@TempDir Path dir) {
        LocalDiskFileStore store = new LocalDiskFileStore(dir.resolve("missing").toString());
        assertEquals(0, store.deleteOlderThan(Duration.ofDays(1)));
    }

    @Test
    @DisabledOnOs(OS.WINDOWS)
    void storedFilesAreOwnerOnly(@TempDir Path dir) throws IOException {
        LocalDiskFileStore store = new LocalDiskFileStore(dir.resolve("store").toString());
        Path source = Files.writeString(dir.resolve("source"), "hi");

        store.store(new ByteArrayInputStream("hi".getBytes()), "a.pdf", "alice");
        store.store(source, "b.pdf", "alice");

        assertEquals(
                "rwx------",
                PosixFilePermissions.toString(Files.getPosixFilePermissions(dir.resolve("store"))));
        try (Stream<Path> files = Files.list(dir.resolve("store"))) {
            List<Path> stored = files.toList();
            assertEquals(4, stored.size());
            for (Path file : stored) {
                assertEquals(
                        "rw-------",
                        PosixFilePermissions.toString(Files.getPosixFilePermissions(file)));
            }
        }
    }
}
