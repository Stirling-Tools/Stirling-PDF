package stirling.software.common.web.resource;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

import stirling.software.common.web.CacheControl;

/**
 * One resource handler: URL patterns, {@code file:} or {@code classpath:} locations, a
 * Cache-Control policy and optional precompressed (br, gzip) siblings.
 */
public class ResourceHandlerRegistration {

    private final List<String> patterns;
    private final List<Pattern> matchers = new ArrayList<>();
    private final List<String> locations = new ArrayList<>();
    private CacheControl cacheControl;
    private boolean precompressed;
    private String bundledOnlyFolder;

    ResourceHandlerRegistration(String... patterns) {
        this.patterns = List.of(patterns);
        for (String p : patterns) {
            matchers.add(compile(p));
        }
    }

    public ResourceHandlerRegistration addResourceLocations(String... locations) {
        this.locations.addAll(List.of(locations));
        return this;
    }

    public ResourceHandlerRegistration setCacheControl(CacheControl cacheControl) {
        this.cacheControl = cacheControl;
        return this;
    }

    /** Spring's EncodedResourceResolver, preferring br over gzip whatever the header order. */
    public ResourceHandlerRegistration precompressed() {
        this.precompressed = true;
        return this;
    }

    /** Serve this top-level folder from classpath locations only. */
    public ResourceHandlerRegistration bundledOnlyFolder(String folder) {
        this.bundledOnlyFolder = folder.toLowerCase(Locale.ROOT);
        return this;
    }

    public List<String> getPatterns() {
        return patterns;
    }

    public List<String> getLocations() {
        return List.copyOf(locations);
    }

    public CacheControl getCacheControl() {
        return cacheControl;
    }

    public boolean isPrecompressed() {
        return precompressed;
    }

    public String getBundledOnlyFolder() {
        return bundledOnlyFolder;
    }

    /** The path within the matched pattern (Spring's extractPathWithinPattern), else null. */
    public String pathWithinPattern(String path) {
        for (int i = 0; i < patterns.size(); i++) {
            if (!matchers.get(i).matcher(path).matches()) {
                continue;
            }
            String pattern = patterns.get(i);
            if (pattern.endsWith("/**")) {
                String prefix = pattern.substring(0, pattern.length() - 2);
                return path.length() <= prefix.length() ? "" : path.substring(prefix.length());
            }
            return path.startsWith("/") ? path.substring(1) : path;
        }
        return null;
    }

    private static Pattern compile(String pattern) {
        StringBuilder regex = new StringBuilder();
        String body =
                pattern.endsWith("/**") ? pattern.substring(0, pattern.length() - 3) : pattern;
        for (String part : body.split("\\*", -1)) {
            if (!regex.isEmpty()) {
                regex.append("[^/]*");
            }
            regex.append(Pattern.quote(part));
        }
        if (pattern.endsWith("/**")) {
            regex.append("(/.*)?");
        }
        return Pattern.compile(regex.toString());
    }
}
