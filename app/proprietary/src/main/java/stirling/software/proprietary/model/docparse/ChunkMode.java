package stirling.software.proprietary.model.docparse;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;

/**
 * How the engine splits a Markdown block that alone exceeds the chunk size.
 *
 * <p>Values MUST match {@code ChunkMode} in {@code engine/src/stirling/contracts/docparse.py}.
 * {@code STRUCTURE} is the default: tables split on row boundaries with repeated headers and other
 * blocks split on line boundaries. {@code LINES} preserves line boundaries; {@code CHARACTERS}
 * keeps the legacy character-based fallback.
 */
public enum ChunkMode {
    CHARACTERS("characters"),
    STRUCTURE("structure"),
    LINES("lines");

    private final String value;

    ChunkMode(String value) {
        this.value = value;
    }

    @JsonValue
    public String getValue() {
        return value;
    }

    @JsonCreator
    public static ChunkMode fromValue(String value) {
        for (ChunkMode mode : values()) {
            if (mode.value.equals(value)) {
                return mode;
            }
        }
        throw new IllegalArgumentException("Unknown chunkMode: " + value);
    }
}
