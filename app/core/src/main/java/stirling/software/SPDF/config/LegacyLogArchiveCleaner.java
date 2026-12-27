package stirling.software.SPDF.config;

import java.io.IOException;
import java.nio.file.DirectoryStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.configuration.InstallationPathConfig;

/**
 * Deletes compressed info-*.log.gz archives once past the GENERAL appender's 7-day limit; its
 * plain-file pattern does not match them, so logback never removes them itself.
 */
@Slf4j
@Component
public class LegacyLogArchiveCleaner {

    // Must match maxHistory of the GENERAL appender in logback.xml.
    static final int MAX_HISTORY_DAYS = 7;

    private static final Pattern LEGACY_ARCHIVE =
            Pattern.compile("info-(\\d{4}-\\d{2}-\\d{2})\\.\\d+\\.log\\.gz");

    private final Clock clock;

    public LegacyLogArchiveCleaner() {
        this(Clock.systemDefaultZone());
    }

    LegacyLogArchiveCleaner(Clock clock) {
        this.clock = clock;
    }

    @Scheduled(initialDelay = 60_000, fixedRate = 6 * 60 * 60 * 1000)
    public void cleanLegacyArchives() {
        clean(Path.of(InstallationPathConfig.getLogPath()));
    }

    int clean(Path logDir) {
        if (!Files.isDirectory(logDir)) {
            return 0;
        }
        LocalDate oldestKept = LocalDate.now(clock).minusDays(MAX_HISTORY_DAYS);
        int deleted = 0;
        try (DirectoryStream<Path> files = Files.newDirectoryStream(logDir, "info-*.log.gz")) {
            for (Path file : files) {
                LocalDate date = archiveDate(file.getFileName().toString());
                if (date != null && date.isBefore(oldestKept) && Files.deleteIfExists(file)) {
                    deleted++;
                }
            }
        } catch (IOException e) {
            log.warn("Could not clean old compressed logs in {}: {}", logDir, e.getMessage());
        }
        if (deleted > 0) {
            log.info(
                    "Deleted {} compressed log file(s) older than {} days",
                    deleted,
                    MAX_HISTORY_DAYS);
        }
        return deleted;
    }

    private static LocalDate archiveDate(String name) {
        Matcher m = LEGACY_ARCHIVE.matcher(name);
        if (!m.matches()) {
            return null;
        }
        try {
            return LocalDate.parse(m.group(1));
        } catch (DateTimeParseException e) {
            return null;
        }
    }
}
