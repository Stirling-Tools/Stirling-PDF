package stirling.software.proprietary.testsupport.forka.mvc;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.fail;

import java.lang.reflect.Method;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Iterator;
import java.util.List;
import java.util.Map;

import tools.jackson.databind.JsonNode;

/** Spring-named result matchers: status, jsonPath (dotted/indexed paths), header, content. */
public final class MockMvcResultMatchers {

    private MockMvcResultMatchers() {}

    public static StatusMatchers status() {
        return new StatusMatchers();
    }

    public static JsonPathMatchers jsonPath(String expression, Object... args) {
        return new JsonPathMatchers(
                args.length == 0 ? expression : String.format(expression, args));
    }

    public static HeaderMatchers header() {
        return new HeaderMatchers();
    }

    public static ContentMatchers content() {
        return new ContentMatchers();
    }

    public static ResultMatcher redirectedUrl(String url) {
        return r -> {
            String actual = r.getResponse().getRedirectedUrl();
            if (actual == null) {
                actual = r.getResponse().getHeader("Location");
            }
            assertEquals(url, actual, "Redirected URL");
        };
    }

    public static final class StatusMatchers {
        public ResultMatcher is(int code) {
            return r ->
                    assertEquals(
                            code,
                            r.getResponse().getStatus(),
                            "Status (body: " + r.getResponse().getContentAsString() + ")");
        }

        public ResultMatcher isOk() {
            return is(200);
        }

        public ResultMatcher isCreated() {
            return is(201);
        }

        public ResultMatcher isAccepted() {
            return is(202);
        }

        public ResultMatcher isNoContent() {
            return is(204);
        }

        public ResultMatcher isMultiStatus() {
            return is(207);
        }

        public ResultMatcher isFound() {
            return is(302);
        }

        public ResultMatcher isSeeOther() {
            return is(303);
        }

        public ResultMatcher isBadRequest() {
            return is(400);
        }

        public ResultMatcher isUnauthorized() {
            return is(401);
        }

        public ResultMatcher isForbidden() {
            return is(403);
        }

        public ResultMatcher isNotFound() {
            return is(404);
        }

        public ResultMatcher isMethodNotAllowed() {
            return is(405);
        }

        public ResultMatcher isConflict() {
            return is(409);
        }

        public ResultMatcher isGone() {
            return is(410);
        }

        public ResultMatcher isPayloadTooLarge() {
            return is(413);
        }

        public ResultMatcher isUnsupportedMediaType() {
            return is(415);
        }

        public ResultMatcher isUnprocessableEntity() {
            return is(422);
        }

        public ResultMatcher isTooManyRequests() {
            return is(429);
        }

        public ResultMatcher isInternalServerError() {
            return is(500);
        }

        public ResultMatcher isBadGateway() {
            return is(502);
        }

        public ResultMatcher isServiceUnavailable() {
            return is(503);
        }

        public ResultMatcher is2xxSuccessful() {
            return range(200);
        }

        public ResultMatcher is3xxRedirection() {
            return range(300);
        }

        public ResultMatcher is4xxClientError() {
            return range(400);
        }

        public ResultMatcher is5xxServerError() {
            return range(500);
        }

        private ResultMatcher range(int base) {
            return r -> {
                int s = r.getResponse().getStatus();
                assertTrue(
                        s >= base && s < base + 100, "Status " + s + " not in " + base + " range");
            };
        }
    }

    public static final class JsonPathMatchers {
        private final String expression;

        JsonPathMatchers(String expression) {
            this.expression = expression;
        }

        private Object[] read(MvcResult r) throws Exception {
            String body = r.getResponse().getContentAsString();
            if (body == null || body.isBlank()) {
                return null;
            }
            JsonNode node = MockMvc.JSON.readTree(body);
            String expr = expression.trim();
            if (!expr.startsWith("$")) {
                expr = "$." + expr;
            }
            boolean length = expr.endsWith(".length()");
            if (length) {
                expr = expr.substring(0, expr.length() - ".length()".length());
            }
            int i = 1;
            while (i < expr.length()) {
                char c = expr.charAt(i);
                if (c == '.') {
                    int j = i + 1;
                    while (j < expr.length() && expr.charAt(j) != '.' && expr.charAt(j) != '[') {
                        j++;
                    }
                    String key = expr.substring(i + 1, j);
                    if (node == null || !node.isObject() || !node.has(key)) {
                        return null;
                    }
                    node = node.get(key);
                    i = j;
                } else if (c == '[') {
                    int j = expr.indexOf(']', i);
                    String inner = expr.substring(i + 1, j).trim();
                    if (inner.startsWith("'") || inner.startsWith("\"")) {
                        String key = inner.substring(1, inner.length() - 1);
                        if (node == null || !node.isObject() || !node.has(key)) {
                            return null;
                        }
                        node = node.get(key);
                    } else {
                        int idx = Integer.parseInt(inner);
                        if (node == null || !node.isArray()) {
                            return null;
                        }
                        if (idx < 0) {
                            idx = node.size() + idx;
                        }
                        if (idx < 0 || idx >= node.size()) {
                            return null;
                        }
                        node = node.get(idx);
                    }
                    i = j + 1;
                } else {
                    throw new IllegalArgumentException("Unsupported JSON path: " + expression);
                }
            }
            if (length) {
                return new Object[] {node == null ? null : node.size()};
            }
            return new Object[] {MockMvc.JSON.treeToValue(node, Object.class)};
        }

        public ResultMatcher value(Object expected) {
            return r -> {
                Object[] v = read(r);
                Object actual = v == null ? null : v[0];
                if (isHamcrest(expected)) {
                    Method m = expected.getClass().getMethod("matches", Object.class);
                    m.setAccessible(true);
                    assertTrue(
                            (Boolean) m.invoke(expected, actual),
                            "JSON path \"" + expression + "\": " + expected + " but was " + actual);
                    return;
                }
                if (v == null && expected != null) {
                    fail(
                            "No value at JSON path \""
                                    + expression
                                    + "\" in "
                                    + r.getResponse().getContentAsString());
                }
                assertTrue(
                        jsonEquals(expected, actual),
                        "JSON path \""
                                + expression
                                + "\" expected "
                                + expected
                                + " but was "
                                + actual);
            };
        }

        public ResultMatcher exists() {
            return r -> {
                Object[] v = read(r);
                assertNotNull(
                        v == null ? null : v[0], "No value at JSON path \"" + expression + "\"");
            };
        }

        public ResultMatcher doesNotExist() {
            return r -> {
                Object[] v = read(r);
                assertNull(
                        v == null ? null : v[0],
                        "Expected no value at JSON path \"" + expression + "\"");
            };
        }

        public ResultMatcher isArray() {
            return r -> {
                Object[] v = read(r);
                assertTrue(
                        v != null && v[0] instanceof List,
                        "Expected array at \"" + expression + "\"");
            };
        }

        public ResultMatcher isMap() {
            return r -> {
                Object[] v = read(r);
                assertTrue(
                        v != null && v[0] instanceof Map,
                        "Expected object at \"" + expression + "\"");
            };
        }

        public ResultMatcher isString() {
            return r -> {
                Object[] v = read(r);
                assertTrue(
                        v != null && v[0] instanceof String,
                        "Expected string at \"" + expression + "\"");
            };
        }

        public ResultMatcher isNumber() {
            return r -> {
                Object[] v = read(r);
                assertTrue(
                        v != null && v[0] instanceof Number,
                        "Expected number at \"" + expression + "\"");
            };
        }

        public ResultMatcher isBoolean() {
            return r -> {
                Object[] v = read(r);
                assertTrue(
                        v != null && v[0] instanceof Boolean,
                        "Expected boolean at \"" + expression + "\"");
            };
        }

        public ResultMatcher isEmpty() {
            return r -> {
                Object[] v = read(r);
                assertTrue(
                        empty(v == null ? null : v[0]), "Expected empty at \"" + expression + "\"");
            };
        }

        public ResultMatcher isNotEmpty() {
            return r -> {
                Object[] v = read(r);
                assertTrue(
                        !empty(v == null ? null : v[0]),
                        "Expected non-empty at \"" + expression + "\"");
            };
        }

        private static boolean empty(Object o) {
            return o == null
                    || (o instanceof String s && s.isEmpty())
                    || (o instanceof Collection<?> c && c.isEmpty())
                    || (o instanceof Map<?, ?> m && m.isEmpty());
        }
    }

    static boolean isHamcrest(Object o) {
        if (o == null) {
            return false;
        }
        for (Class<?> c = o.getClass(); c != null; c = c.getSuperclass()) {
            for (Class<?> i : c.getInterfaces()) {
                if (i.getName().equals("org.hamcrest.Matcher")) {
                    return true;
                }
            }
        }
        return false;
    }

    static boolean jsonEquals(Object expected, Object actual) {
        if (expected == null || actual == null) {
            return expected == actual;
        }
        if (expected instanceof Number e && actual instanceof Number a) {
            return new BigDecimal(e.toString()).compareTo(new BigDecimal(a.toString())) == 0;
        }
        if (expected instanceof Enum<?> e) {
            return e.name().equals(actual);
        }
        if (expected instanceof Character c) {
            return String.valueOf(c).equals(actual);
        }
        if (expected.getClass().isArray() && actual instanceof List<?> list) {
            List<Object> exp = new ArrayList<>();
            for (int i = 0; i < java.lang.reflect.Array.getLength(expected); i++) {
                exp.add(java.lang.reflect.Array.get(expected, i));
            }
            return jsonEquals(exp, list);
        }
        if (expected instanceof Collection<?> e && actual instanceof List<?> a) {
            if (e.size() != a.size()) {
                return false;
            }
            Iterator<?> ie = e.iterator();
            for (Object x : a) {
                if (!jsonEquals(ie.next(), x)) {
                    return false;
                }
            }
            return true;
        }
        return expected.equals(actual)
                || (!(expected instanceof String)
                        && !(expected instanceof Boolean)
                        && !(expected instanceof Map)
                        && expected.toString().equals(String.valueOf(actual)));
    }

    public static final class HeaderMatchers {
        public ResultMatcher string(String name, Object expected) {
            return r -> {
                String actual = r.getResponse().getHeader(name);
                if (isHamcrest(expected)) {
                    Method m = expected.getClass().getMethod("matches", Object.class);
                    m.setAccessible(true);
                    assertTrue(
                            (Boolean) m.invoke(expected, actual),
                            "Header " + name + " was " + actual);
                    return;
                }
                assertEquals(expected, actual, "Response header '" + name + "'");
            };
        }

        public ResultMatcher exists(String name) {
            return r ->
                    assertTrue(r.getResponse().containsHeader(name), "Header " + name + " missing");
        }

        public ResultMatcher doesNotExist(String name) {
            return r ->
                    assertTrue(
                            !r.getResponse().containsHeader(name), "Header " + name + " present");
        }
    }

    public static final class ContentMatchers {
        public ResultMatcher string(Object expected) {
            return r -> {
                String actual = r.getResponse().getContentAsString();
                if (isHamcrest(expected)) {
                    Method m = expected.getClass().getMethod("matches", Object.class);
                    m.setAccessible(true);
                    assertTrue((Boolean) m.invoke(expected, actual), "Content was " + actual);
                    return;
                }
                assertEquals(expected, actual, "Response content");
            };
        }

        public ResultMatcher bytes(byte[] expected) {
            return r ->
                    assertArrayEquals(
                            expected, r.getResponse().getContentAsByteArray(), "Response content");
        }

        public ResultMatcher contentType(Object expected) {
            return r -> {
                String actual = r.getResponse().getContentType();
                assertNotNull(actual, "Content type not set");
                assertEquals(norm(String.valueOf(expected)), norm(actual), "Content type");
            };
        }

        public ResultMatcher contentTypeCompatibleWith(Object expected) {
            return r -> {
                String actual = r.getResponse().getContentType();
                assertNotNull(actual, "Content type not set");
                assertEquals(
                        norm(String.valueOf(expected)).split(";")[0], norm(actual).split(";")[0]);
            };
        }

        private static String norm(String ct) {
            return ct.replace(" ", "").toLowerCase(java.util.Locale.ROOT);
        }

        /** Lenient JSON comparison: extra actual fields allowed, array order ignored. */
        public ResultMatcher json(String expected) {
            return r -> {
                JsonNode e = MockMvc.JSON.readTree(expected);
                JsonNode a = MockMvc.JSON.readTree(r.getResponse().getContentAsString());
                assertTrue(
                        lenient(e, a),
                        "JSON mismatch: expected "
                                + expected
                                + " but was "
                                + r.getResponse().getContentAsString());
            };
        }

        private static boolean lenient(JsonNode e, JsonNode a) {
            if (e.isObject()) {
                if (!a.isObject()) {
                    return false;
                }
                for (Map.Entry<String, JsonNode> f : e.properties()) {
                    if (!a.has(f.getKey()) || !lenient(f.getValue(), a.get(f.getKey()))) {
                        return false;
                    }
                }
                return true;
            }
            if (e.isArray()) {
                if (!a.isArray() || a.size() != e.size()) {
                    return false;
                }
                List<JsonNode> remaining = new ArrayList<>();
                a.forEach(remaining::add);
                for (JsonNode x : e) {
                    boolean found = false;
                    for (Iterator<JsonNode> it = remaining.iterator(); it.hasNext(); ) {
                        if (lenient(x, it.next())) {
                            it.remove();
                            found = true;
                            break;
                        }
                    }
                    if (!found) {
                        return false;
                    }
                }
                return true;
            }
            if (e.isNumber() && a.isNumber()) {
                return e.decimalValue().compareTo(a.decimalValue()) == 0;
            }
            return e.equals(a);
        }
    }
}
