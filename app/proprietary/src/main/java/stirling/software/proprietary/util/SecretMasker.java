package stirling.software.proprietary.util;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.util.RegexPatternUtils;

/** Redacts any map values whose keys match common secret/token patterns. */
@Slf4j
public final class SecretMasker {

    /** The placeholder masked values are replaced with; reads as "a secret is set". */
    public static final String REDACTED = "********";

    private static final Pattern SENSITIVE =
            RegexPatternUtils.getInstance()
                    .getPattern(
                            // Password names also occur inside camelCase fields and arg_ audit
                            // keys, as does a camelCase *Token suffix (participantToken). The rest
                            // are bounded by separators, not \b, so snake_case keys like
                            // refresh_token match; longer alternatives precede their prefixes.
                            "(?i)password|(?-i:[a-z]Token)(?![a-z0-9])|(?<![a-z0-9])(code[_-]?verifier|refresh[_-]?token|access[_-]?token|client[_-]?secret|token|secret[_-]?access[_-]?key|signing[_-]?secret|secret|api[_-]?key|authorization|auth|jwt|cred|cert)(?![a-z0-9])");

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
        if (value instanceof Map<?, ?> m) {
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
        } else {
            return value;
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
