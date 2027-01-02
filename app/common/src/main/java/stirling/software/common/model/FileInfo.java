package stirling.software.common.model;

import java.nio.file.Path;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.Locale;

import com.fasterxml.jackson.annotation.JsonInclude;

import lombok.Data;
import lombok.NoArgsConstructor;

@Data
@NoArgsConstructor
public class FileInfo {
    private static final DateTimeFormatter DATE_FORMATTER =
            DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss");
    private String fileName;
    private String filePath;
    private LocalDateTime modificationDate;
    private long fileSize;
    private LocalDateTime creationDate;

    @JsonInclude(JsonInclude.Include.NON_NULL)
    private Long creationEpochMillis;

    public FileInfo(
            String fileName,
            String filePath,
            LocalDateTime modificationDate,
            long fileSize,
            LocalDateTime creationDate) {
        this(fileName, filePath, modificationDate, fileSize, creationDate, null);
    }

    public FileInfo(
            String fileName,
            String filePath,
            LocalDateTime modificationDate,
            long fileSize,
            LocalDateTime creationDate,
            Long creationEpochMillis) {
        this.fileName = fileName;
        this.filePath = filePath;
        this.modificationDate = modificationDate;
        this.fileSize = fileSize;
        this.creationDate = creationDate;
        this.creationEpochMillis = creationEpochMillis;
    }

    // Converts the file path string to a Path object.
    public Path getFilePathAsPath() {
        return Path.of(filePath);
    }

    // Formats the file size into a human-readable string.
    public String getFormattedFileSize() {
        if (fileSize >= 1024 * 1024 * 1024) {
            return String.format(Locale.ROOT, "%.2f GB", fileSize / (1024.0 * 1024 * 1024));
        } else if (fileSize >= 1024 * 1024) {
            return String.format(Locale.ROOT, "%.2f MB", fileSize / (1024.0 * 1024));
        } else if (fileSize >= 1024) {
            return String.format(Locale.ROOT, "%.2f KB", fileSize / 1024.0);
        } else {
            return String.format("%d Bytes", fileSize);
        }
    }

    // Formats the modification date to a string.
    public String getFormattedModificationDate() {
        return modificationDate.format(DATE_FORMATTER);
    }

    // Formats the creation date to a string.
    public String getFormattedCreationDate() {
        return creationDate.format(DATE_FORMATTER);
    }
}
