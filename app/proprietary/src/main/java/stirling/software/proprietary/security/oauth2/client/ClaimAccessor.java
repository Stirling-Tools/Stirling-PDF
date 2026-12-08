package stirling.software.proprietary.security.oauth2.client;

import java.net.URL;
import java.time.Instant;
import java.util.Collection;
import java.util.Date;
import java.util.List;
import java.util.Map;

/** Typed reads over a claim set, like Spring's {@code ClaimAccessor}. */
public interface ClaimAccessor {

    Map<String, Object> getClaims();

    @SuppressWarnings("unchecked")
    default <T> T getClaim(String claim) {
        return (T) getClaims().get(claim);
    }

    default boolean hasClaim(String claim) {
        return getClaims().get(claim) != null;
    }

    default String getClaimAsString(String claim) {
        Object value = getClaims().get(claim);
        return value == null ? null : value.toString();
    }

    default Boolean getClaimAsBoolean(String claim) {
        Object value = getClaims().get(claim);
        if (value == null) {
            return null;
        }
        return value instanceof Boolean b ? b : Boolean.valueOf(value.toString());
    }

    default Instant getClaimAsInstant(String claim) {
        Object value = getClaims().get(claim);
        if (value == null) {
            return null;
        }
        if (value instanceof Instant i) {
            return i;
        }
        if (value instanceof Date d) {
            return d.toInstant();
        }
        if (value instanceof Number n) {
            return Instant.ofEpochSecond(n.longValue());
        }
        return Instant.parse(value.toString());
    }

    default URL getClaimAsURL(String claim) {
        Object value = getClaims().get(claim);
        if (value == null) {
            return null;
        }
        try {
            return value instanceof URL u ? u : java.net.URI.create(value.toString()).toURL();
        } catch (Exception e) {
            throw new IllegalArgumentException("Unable to convert claim '" + claim + "' to URL", e);
        }
    }

    default List<String> getClaimAsStringList(String claim) {
        Object value = getClaims().get(claim);
        if (value == null) {
            return null;
        }
        if (value instanceof Collection<?> c) {
            return c.stream().map(String::valueOf).toList();
        }
        return List.of(value.toString());
    }

    @SuppressWarnings("unchecked")
    default Map<String, Object> getClaimAsMap(String claim) {
        Object value = getClaims().get(claim);
        return value instanceof Map<?, ?> m ? (Map<String, Object>) m : null;
    }
}
