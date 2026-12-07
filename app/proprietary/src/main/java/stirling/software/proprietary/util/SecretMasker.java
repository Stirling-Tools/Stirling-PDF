package stirling.software.proprietary.util;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

import org.springframework.http.HttpEntity;
import org.springframework.web.multipart.MultipartFile;

import com.fasterxml.jackson.annotation.JsonIncludeProperties;

import jakarta.persistence.Entity;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.util.RegexPatternUtils;

import tools.jackson.core.JsonGenerator;
import tools.jackson.databind.SerializationContext;
import tools.jackson.databind.SerializationFeature;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.module.SimpleModule;
import tools.jackson.databind.ser.std.StdSerializer;

/** Redacts any map values whose keys match common secret/token patterns. */
@Slf4j
public final class SecretMasker {

    /** The placeholder masked values are replaced with; reads as "a secret is set". */
    public static final String REDACTED = "********";

    private static final Pattern SENSITIVE =
            RegexPatternUtils.getInstance()
                    .getPattern(
                            // Password names also occur inside camelCase fields and arg_ audit
                            // keys, as do camelCase *Token and *Secret suffixes (participantToken,
                            // mfaSecret); requireToken is a signing flag, not a token. The rest
                            // are bounded by separators, not \b, so snake_case keys like
                            // refresh_token match; longer alternatives precede their prefixes.
                            "(?i)password|(?-i:[a-z](?<!require)(?:Token|Secret))(?![a-z0-9])|(?<![a-z0-9])(code[_-]?verifier|mfa[_-]?code|code|pin|refresh[_-]?token|access[_-]?token|client[_-]?secret|token|secret[_-]?access[_-]?key|signing[_-]?secret|secret|api[_-]?key|authorization|auth|jwt|cred|cert)(?![a-z0-9])");

    // Audit data may hold request DTOs and response bodies; turning them into maps lets the key
    // rules reach their fields. Uploads keep only name and size so a file is never read here, and
    // byte arrays only their length, since a keystore's bytes are key material under any name.
    private static final JsonMapper STRUCTURE =
            JsonMapper.builder()
                    .addMixIn(MultipartFile.class, FileSummary.class)
                    .addModule(new SimpleModule().addSerializer(byte[].class, new BinarySummary()))
                    .disable(SerializationFeature.FAIL_ON_EMPTY_BEANS)
                    .build();

    @JsonIncludeProperties({"originalFilename", "size"})
    private interface FileSummary {}

    private static final class BinarySummary extends StdSerializer<byte[]> {
        BinarySummary() {
            super(byte[].class);
        }

        @Override
        public void serialize(byte[] value, JsonGenerator gen, SerializationContext ctxt) {
            gen.writeString("[binary data length=" + value.length + "]");
        }
    }

    private SecretMasker() {}

    public static Map<String, Object> mask(Map<String, Object> in) {
        if (in == null) return null;

        return in.entrySet().stream()
                .filter(e -> e.getValue() != null)
                .collect(
                        Collectors.toMap(
                                Map.Entry::getKey, e -> maskValue(e.getKey(), e.getValue())));
    }

    private static Object deepMask(Object value) {
        if (value == null) {
            return null;
        } else if (value instanceof Map<?, ?> m) {
            return m.entrySet().stream()
                    .filter(e -> e.getValue() != null)
                    .collect(
                            Collectors.toMap(
                                    Map.Entry::getKey,
                                    e ->
                                            maskValue(
                                                    e.getKey() instanceof String key ? key : null,
                                                    e.getValue())));
        } else if (value instanceof List<?> list) {
            return list.stream().map(SecretMasker::deepMask).toList();
        } else if (value instanceof HttpEntity<?> entity) {
            return deepMask(entity.getBody());
        } else if (isOwnDataType(value)) {
            return deepMask(structure(value));
        } else {
            return value;
        }
    }

    private static boolean isOwnDataType(Object value) {
        Class<?> type = value.getClass();
        return type.getName().startsWith("stirling.software.")
                && !type.isEnum()
                && !type.isAnnotationPresent(Entity.class);
    }

    // A value that cannot be read as data is reduced to its type name: falling back to toString()
    // is how a DTO's secrets reached the audit log.
    private static Object structure(Object value) {
        try {
            return STRUCTURE.convertValue(value, Object.class);
        } catch (RuntimeException | StackOverflowError e) {
            return "[" + value.getClass().getSimpleName() + "]";
        }
    }

    /**
     * Redacts named secrets and nested maps/lists before callers stringify them; input is
     * unchanged.
     */
    public static Object maskValue(String key, Object value) {
        if (key != null && SENSITIVE.matcher(key).find()) {
            return REDACTED;
        }
        return deepMask(value);
    }

    /**
     * Restore top-level values the caller sent back as the {@link #REDACTED} sentinel from the
     * stored map, so a masked read can round-trip through an edit without re-typing secrets. A
     * sentinel with no stored counterpart is left as-is (it fails whatever validates it, rather
     * than silently passing an unset secret).
     */
    public static Map<String, Object> restoreRedacted(
            Map<String, Object> incoming, Map<String, Object> stored) {
        if (incoming == null || stored == null) {
            return incoming;
        }
        Map<String, Object> merged = new LinkedHashMap<>(incoming);
        merged.replaceAll(
                (key, value) ->
                        REDACTED.equals(value) && stored.containsKey(key)
                                ? stored.get(key)
                                : value);
        return merged;
    }
}
