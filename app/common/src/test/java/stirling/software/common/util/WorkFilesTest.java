package stirling.software.common.util;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;

import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.DisabledOnOs;
import org.junit.jupiter.api.condition.OS;
import org.junit.jupiter.api.io.TempDir;

class WorkFilesTest {

    @TempDir Path dir;

    @Test
    void copyReplacesLongerContentAndReturnsTheBytesWritten() throws IOException {
        Path target = Files.writeString(dir.resolve("target"), "something longer");

        assertEquals(3, WorkFiles.copy(new ByteArrayInputStream(new byte[] {1, 2, 3}), target));
        assertArrayEquals(new byte[] {1, 2, 3}, Files.readAllBytes(target));
    }

    @Test
    void copyFromAPathKeepsTheSource() throws IOException {
        Path source = Files.writeString(dir.resolve("source"), "content");
        Path target = dir.resolve("target");

        assertEquals(7, WorkFiles.copy(source, target));
        assertEquals("content", Files.readString(target));
        assertTrue(Files.exists(source));
    }

    @Test
    void createDirectoryCreatesMissingParentsAndAcceptsAnExistingDirectory() throws IOException {
        Path nested = dir.resolve("a/b/c");

        WorkFiles.createDirectory(nested);
        WorkFiles.createDirectory(nested);

        assertTrue(Files.isDirectory(nested));
    }

    @Nested
    @DisabledOnOs(OS.WINDOWS)
    class PosixAttributes {

        @Test
        void copyKeepsTheAttributesOfAnExistingFile() throws IOException {
            Path source = withMode(Files.writeString(dir.resolve("source"), "x"), "rw-r--r--");
            Path target = Files.createTempFile(dir, "target", ".pdf");

            WorkFiles.copy(source, target);
            assertEquals("rw-------", mode(target));
            WorkFiles.copy(new ByteArrayInputStream(new byte[1]), target);
            assertEquals("rw-------", mode(target));
        }

        @Test
        void newFilesAndDirectoriesAreOwnerOnly() throws IOException {
            Path file = dir.resolve("file");
            Path folder = dir.resolve("folder");

            WorkFiles.copy(new ByteArrayInputStream(new byte[1]), file);
            WorkFiles.createDirectory(folder);

            assertEquals("rw-------", mode(file));
            assertEquals("rwx------", mode(folder));
        }

        @Test
        void onlyADefaultDirectoryHasItsAttributesChanged() throws IOException {
            Path chosen = withMode(Files.createDirectory(dir.resolve("chosen")), "rwxr-xr-x");
            Path standard = withMode(Files.createDirectory(dir.resolve("standard")), "rwxr-xr-x");

            WorkFiles.createDirectory(chosen);
            WorkFiles.createDefaultDirectory(standard);

            assertEquals("rwxr-xr-x", mode(chosen));
            assertEquals("rwx------", mode(standard));
        }

        @Test
        void theTargetOfALinkKeepsItsAttributes() throws IOException {
            Path target = withMode(Files.createDirectory(dir.resolve("linked")), "rwxr-xr-x");

            WorkFiles.createDefaultDirectory(Files.createSymbolicLink(dir.resolve("link"), target));

            assertEquals("rwxr-xr-x", mode(target));
        }

        @Test
        void aDirectoryOfAnotherAccountIsRefusedUnlessItIsRoots() throws IOException {
            Path existing = withMode(Files.createDirectory(dir.resolve("existing")), "rwxrwxrwx");

            assertThrows(IOException.class, () -> WorkFiles.claim(existing, 1000, 1001));
            assertThrows(IOException.class, () -> WorkFiles.claim(existing, 1000, 0));
            WorkFiles.claim(existing, 0, 1001);

            assertEquals("rwxrwxrwx", mode(existing));
        }

        private static Path withMode(Path path, String mode) throws IOException {
            return Files.setPosixFilePermissions(path, PosixFilePermissions.fromString(mode));
        }

        private static String mode(Path path) throws IOException {
            return PosixFilePermissions.toString(Files.getPosixFilePermissions(path));
        }
    }
}
