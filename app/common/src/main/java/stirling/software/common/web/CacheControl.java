package stirling.software.common.web;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.TimeUnit;

/** Builder for a {@code Cache-Control} header value. */
public final class CacheControl {

    private Duration maxAge;
    private boolean noCache;
    private boolean noStore;
    private boolean mustRevalidate;
    private boolean cachePublic;
    private boolean cachePrivate;
    private boolean immutable;
    private boolean noTransform;
    private Duration staleWhileRevalidate;

    private CacheControl() {}

    public static CacheControl empty() {
        return new CacheControl();
    }

    public static CacheControl maxAge(long maxAge, TimeUnit unit) {
        return maxAge(Duration.ofSeconds(unit.toSeconds(maxAge)));
    }

    public static CacheControl maxAge(Duration maxAge) {
        CacheControl cc = new CacheControl();
        cc.maxAge = maxAge;
        return cc;
    }

    public static CacheControl noCache() {
        CacheControl cc = new CacheControl();
        cc.noCache = true;
        return cc;
    }

    public static CacheControl noStore() {
        CacheControl cc = new CacheControl();
        cc.noStore = true;
        return cc;
    }

    public CacheControl mustRevalidate() {
        mustRevalidate = true;
        return this;
    }

    public CacheControl cachePublic() {
        cachePublic = true;
        return this;
    }

    public CacheControl cachePrivate() {
        cachePrivate = true;
        return this;
    }

    public CacheControl immutable() {
        immutable = true;
        return this;
    }

    public CacheControl noTransform() {
        noTransform = true;
        return this;
    }

    public CacheControl staleWhileRevalidate(Duration duration) {
        staleWhileRevalidate = duration;
        return this;
    }

    /** The header value, or {@code null} when nothing was set. */
    public String getHeaderValue() {
        List<String> parts = new ArrayList<>();
        if (maxAge != null) parts.add("max-age=" + maxAge.getSeconds());
        if (noCache) parts.add("no-cache");
        if (noStore) parts.add("no-store");
        if (mustRevalidate) parts.add("must-revalidate");
        if (noTransform) parts.add("no-transform");
        if (cachePublic) parts.add("public");
        if (cachePrivate) parts.add("private");
        if (staleWhileRevalidate != null) {
            parts.add("stale-while-revalidate=" + staleWhileRevalidate.getSeconds());
        }
        if (immutable) parts.add("immutable");
        return parts.isEmpty() ? null : String.join(", ", parts);
    }

    @Override
    public String toString() {
        return "CacheControl [" + getHeaderValue() + "]";
    }
}
