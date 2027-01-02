package stirling.software.SPDF.config;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class LegacyLogArchiveCleanerTest {

    private final LegacyLogArchiveCleaner cleaner =
            new LegacyLogArchiveCleaner(
                    Clock.fixed(Instant.parse("2026-12-08T12:00:00Z"), ZoneOffset.UTC));

    @Test
    void deletesOnlyLegacyArchivesPastTheLimit(@TempDir Path dir) throws Exception {
        Path expired = Files.createFile(dir.resolve("info-2026-11-30.0.log.gz"));
        Path expiredIndexed = Files.createFile(dir.resolve("info-2026-11-18.3.log.gz"));
        Path lastKeptDay = Files.createFile(dir.resolve("info-2026-12-01.0.log.gz"));
        Path recent = Files.createFile(dir.resolve("info-2026-12-07.2.log.gz"));
        Path plainArchive = Files.createFile(dir.resolve("info-2026-11-01.0.log"));
        Path authArchive = Files.createFile(dir.resolve("auth-2026-11-01.0.log.gz"));
        Path current = Files.createFile(dir.resolve("info.log"));

        assertEquals(2, cleaner.clean(dir));

        assertFalse(Files.exists(expired));
        assertFalse(Files.exists(expiredIndexed));
        assertTrue(Files.exists(lastKeptDay));
        assertTrue(Files.exists(recent));
        assertTrue(Files.exists(plainArchive));
        assertTrue(Files.exists(authArchive));
        assertTrue(Files.exists(current));
    }

    @Test
    void ignoresNamesWithoutAValidDate(@TempDir Path dir) throws Exception {
        Path odd = Files.createFile(dir.resolve("info-2026-13-45.0.log.gz"));
        Path renamed = Files.createFile(dir.resolve("info-backup.log.gz"));

        assertEquals(0, cleaner.clean(dir));

        assertTrue(Files.exists(odd));
        assertTrue(Files.exists(renamed));
    }

    @Test
    void missingFolderIsNotAnError(@TempDir Path dir) {
        assertEquals(0, cleaner.clean(dir.resolve("absent")));
    }
}
