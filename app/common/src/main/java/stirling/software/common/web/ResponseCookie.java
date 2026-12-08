package stirling.software.common.web;

import java.time.Duration;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;

/** An immutable cookie whose {@link #toString()} is a {@code Set-Cookie} header value. */
public final class ResponseCookie {

    private final String name;
    private final String value;
    private final Duration maxAge;
    private final String domain;
    private final String path;
    private final boolean secure;
    private final boolean httpOnly;
    private final String sameSite;

    private ResponseCookie(Builder b) {
        this.name = b.name;
        this.value = b.value == null ? "" : b.value;
        this.maxAge = b.maxAge;
        this.domain = b.domain;
        this.path = b.path;
        this.secure = b.secure;
        this.httpOnly = b.httpOnly;
        this.sameSite = b.sameSite;
    }

    public static Builder from(String name, String value) {
        return new Builder(name, value);
    }

    public static Builder from(String name) {
        return new Builder(name, "");
    }

    public String getName() {
        return name;
    }

    public String getValue() {
        return value;
    }

    public Duration getMaxAge() {
        return maxAge;
    }

    public String getDomain() {
        return domain;
    }

    public String getPath() {
        return path;
    }

    public boolean isSecure() {
        return secure;
    }

    public boolean isHttpOnly() {
        return httpOnly;
    }

    public String getSameSite() {
        return sameSite;
    }

    @Override
    public String toString() {
        StringBuilder sb = new StringBuilder(name).append('=').append(value);
        if (path != null && !path.isEmpty()) sb.append("; Path=").append(path);
        if (domain != null && !domain.isEmpty()) sb.append("; Domain=").append(domain);
        if (maxAge != null && !maxAge.isNegative()) {
            sb.append("; Max-Age=").append(maxAge.getSeconds());
            ZonedDateTime expires =
                    maxAge.isZero()
                            ? ZonedDateTime.ofInstant(java.time.Instant.EPOCH, ZoneOffset.UTC)
                            : ZonedDateTime.now(ZoneOffset.UTC).plus(maxAge);
            sb.append("; Expires=").append(DateTimeFormatter.RFC_1123_DATE_TIME.format(expires));
        }
        if (secure) sb.append("; Secure");
        if (httpOnly) sb.append("; HttpOnly");
        if (sameSite != null && !sameSite.isEmpty()) sb.append("; SameSite=").append(sameSite);
        return sb.toString();
    }

    public static final class Builder {
        private final String name;
        private final String value;
        private Duration maxAge = Duration.ofSeconds(-1);
        private String domain;
        private String path;
        private boolean secure;
        private boolean httpOnly;
        private String sameSite;

        private Builder(String name, String value) {
            this.name = name;
            this.value = value;
        }

        public Builder maxAge(Duration maxAge) {
            this.maxAge = maxAge;
            return this;
        }

        public Builder maxAge(long seconds) {
            this.maxAge = Duration.ofSeconds(seconds);
            return this;
        }

        public Builder domain(String domain) {
            this.domain = domain;
            return this;
        }

        public Builder path(String path) {
            this.path = path;
            return this;
        }

        public Builder secure(boolean secure) {
            this.secure = secure;
            return this;
        }

        public Builder httpOnly(boolean httpOnly) {
            this.httpOnly = httpOnly;
            return this;
        }

        public Builder sameSite(String sameSite) {
            this.sameSite = sameSite;
            return this;
        }

        public ResponseCookie build() {
            return new ResponseCookie(this);
        }
    }
}
