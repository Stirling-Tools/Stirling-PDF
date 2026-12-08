package stirling.software.proprietary.testsupport.web;

import java.util.List;
import java.util.Locale;
import java.util.Map;

import jakarta.ws.rs.core.Cookie;
import jakarta.ws.rs.core.HttpHeaders;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.core.MultivaluedHashMap;
import jakarta.ws.rs.core.MultivaluedMap;

/** Mutable JAX-RS request headers for calling resource methods directly. */
public class JaxrsHttpHeaders implements HttpHeaders {

    private final MultivaluedMap<String, String> headers = new MultivaluedHashMap<>();

    public JaxrsHttpHeaders add(String name, String value) {
        headers.add(name, value);
        return this;
    }

    @Override
    public List<String> getRequestHeader(String name) {
        return headers.entrySet().stream()
                .filter(e -> e.getKey().equalsIgnoreCase(name))
                .flatMap(e -> e.getValue().stream())
                .toList();
    }

    @Override
    public String getHeaderString(String name) {
        List<String> values = getRequestHeader(name);
        return values.isEmpty() ? null : String.join(",", values);
    }

    @Override
    public MultivaluedMap<String, String> getRequestHeaders() {
        return headers;
    }

    @Override
    public List<MediaType> getAcceptableMediaTypes() {
        return List.of(MediaType.WILDCARD_TYPE);
    }

    @Override
    public List<Locale> getAcceptableLanguages() {
        return List.of();
    }

    @Override
    public MediaType getMediaType() {
        return null;
    }

    @Override
    public Locale getLanguage() {
        return null;
    }

    @Override
    public Map<String, Cookie> getCookies() {
        return Map.of();
    }

    @Override
    public java.util.Date getDate() {
        return null;
    }

    @Override
    public int getLength() {
        return -1;
    }

    @Override
    public boolean containsHeaderString(
            String name,
            String valueSeparatorRegex,
            java.util.function.Predicate<String> valuePredicate) {
        return getRequestHeader(name).stream()
                .flatMap(v -> java.util.Arrays.stream(v.split(valueSeparatorRegex)))
                .map(String::trim)
                .anyMatch(valuePredicate);
    }
}
