package stirling.software.common.util;

import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Proxy;
import java.net.ProxySelector;
import java.net.SocketAddress;
import java.net.URI;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;

import lombok.extern.slf4j.Slf4j;

/**
 * Outbound proxy choice for the desktop app's bundled backend, kept in step with the Tauri shell's
 * reqwest clients so both halves of the app reach the network the same way.
 *
 * <p>The desktop launcher starts the JVM with {@code java.net.useSystemProxies=true}, so the
 * wrapped JDK selector follows the OS proxy settings (on Windows: static proxy, PAC script and
 * WPAD, with the bypass list). This selector adds, in order:
 *
 * <ol>
 *   <li>Loopback hosts always go direct. The JDK's system path has no implicit loopback bypass, and
 *       the backend calls its own API on {@code http://localhost}.
 *   <li>{@code NO_PROXY} entries go direct, with reqwest's rules: comma-separated domains (each
 *       also matching its subdomains), IP addresses, CIDR ranges and {@code *}.
 *   <li>{@code HTTPS_PROXY} / {@code HTTP_PROXY}, falling back to {@code ALL_PROXY}, win over the
 *       OS settings. Upper case is read before lower case.
 * </ol>
 *
 * <p>Only http and https are proxied, as in reqwest; raw sockets stay direct. Credentials in a
 * proxy URL are not sent: {@code java.net.http.HttpClient} takes them per client, not globally.
 */
@Slf4j
public final class DesktopProxySelector extends ProxySelector {

    private static final List<Proxy> DIRECT = List.of(Proxy.NO_PROXY);

    private final ProxySelector system;
    private final Proxy httpProxy;
    private final Proxy httpsProxy;
    private final NoProxy noProxy;

    DesktopProxySelector(ProxySelector system, Map<String, String> env) {
        this.system = system;
        Proxy all = parseProxy(env, "ALL_PROXY", "all_proxy");
        Proxy http = parseProxy(env, "HTTP_PROXY", "http_proxy");
        Proxy https = parseProxy(env, "HTTPS_PROXY", "https_proxy");
        this.httpProxy = http != null ? http : all;
        this.httpsProxy = https != null ? https : all;
        this.noProxy = NoProxy.parse(firstSet(env, "NO_PROXY", "no_proxy"));
    }

    /**
     * Makes this the JVM-wide default selector when running as the desktop backend; a no-op
     * otherwise, since servers configure proxies through their own JVM options. Must run before any
     * HTTP client is built: a client captures the default selector when it is built.
     */
    public static void installIfDesktop() {
        if (!Boolean.getBoolean("STIRLING_PDF_TAURI_MODE")) {
            return;
        }
        DesktopProxySelector selector =
                new DesktopProxySelector(ProxySelector.getDefault(), System.getenv());
        ProxySelector.setDefault(selector);
        log.info(
                "Outbound proxy: http via {}, https via {}",
                describe(selector.httpProxy),
                describe(selector.httpsProxy));
    }

    @Override
    public List<Proxy> select(URI uri) {
        if (uri == null) {
            throw new IllegalArgumentException("uri must not be null");
        }
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        boolean https = scheme.equals("https");
        if (!https && !scheme.equals("http")) {
            return DIRECT;
        }
        String host = hostOf(uri);
        if (host == null || isLoopback(host) || noProxy.matches(host)) {
            return DIRECT;
        }
        Proxy fromEnv = https ? httpsProxy : httpProxy;
        if (fromEnv != null) {
            return List.of(fromEnv);
        }
        return system != null ? system.select(uri) : DIRECT;
    }

    @Override
    public void connectFailed(URI uri, SocketAddress address, IOException e) {
        if (system != null) {
            system.connectFailed(uri, address, e);
        }
    }

    private static String describe(Proxy proxy) {
        if (proxy == null) {
            return "OS settings";
        }
        InetSocketAddress address = (InetSocketAddress) proxy.address();
        return address.getHostString() + ":" + address.getPort();
    }

    private static String firstSet(Map<String, String> env, String upper, String lower) {
        String value = env.get(upper);
        if (value == null || value.isBlank()) {
            value = env.get(lower);
        }
        return value == null || value.isBlank() ? null : value.strip();
    }

    /** Never logs the value: it may carry credentials. */
    private static Proxy parseProxy(Map<String, String> env, String upper, String lower) {
        String value = firstSet(env, upper, lower);
        if (value == null) {
            return null;
        }
        URI uri;
        try {
            uri = URI.create(value.contains("://") ? value : "http://" + value);
        } catch (IllegalArgumentException e) {
            log.warn("Ignoring {}: not a valid proxy URL", upper);
            return null;
        }
        String scheme = uri.getScheme().toLowerCase(Locale.ROOT);
        // An https:// proxy URL is taken as a plain HTTP proxy: the JDK cannot speak TLS to a
        // proxy.
        if (!scheme.equals("http") && !scheme.equals("https")) {
            log.warn("Ignoring {}: only http:// proxies are supported, not {}://", upper, scheme);
            return null;
        }
        String host = hostOf(uri);
        if (host == null) {
            log.warn("Ignoring {}: no proxy host", upper);
            return null;
        }
        if (uri.getRawUserInfo() != null) {
            log.warn("{} has credentials; the backend does not send them to the proxy", upper);
        }
        int port = uri.getPort() != -1 ? uri.getPort() : scheme.equals("https") ? 443 : 80;
        return new Proxy(Proxy.Type.HTTP, InetSocketAddress.createUnresolved(host, port));
    }

    /**
     * Lower-cased host without IPv6 brackets. Falls back to the authority for hosts {@link URI}
     * rejects, such as names with underscores.
     */
    private static String hostOf(URI uri) {
        String host = uri.getHost();
        if (host == null) {
            String authority = uri.getRawAuthority();
            if (authority == null) {
                return null;
            }
            host = authority.substring(authority.lastIndexOf('@') + 1);
            int portColon = host.lastIndexOf(':');
            if (portColon > host.lastIndexOf(']')) {
                host = host.substring(0, portColon);
            }
        }
        host = host.toLowerCase(Locale.ROOT);
        if (host.startsWith("[") && host.endsWith("]")) {
            host = host.substring(1, host.length() - 1);
        }
        return host.isEmpty() ? null : host;
    }

    private static boolean isLoopback(String host) {
        if (host.equals("localhost") || host.endsWith(".localhost")) {
            return true;
        }
        InetAddress address = parseLiteral(host);
        return address != null && address.isLoopbackAddress();
    }

    /** IP literal to address without a DNS lookup; null for anything else. */
    private static InetAddress parseLiteral(String text) {
        try {
            return InetAddress.ofLiteral(text);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    private record NoProxy(boolean all, List<String> domains, List<IpRange> ranges) {

        static NoProxy parse(String value) {
            boolean all = false;
            List<String> domains = new ArrayList<>();
            List<IpRange> ranges = new ArrayList<>();
            if (value != null) {
                for (String raw : value.split(",")) {
                    String entry = raw.strip().toLowerCase(Locale.ROOT);
                    if (entry.isEmpty()) {
                        continue;
                    }
                    if (entry.equals("*")) {
                        all = true;
                        continue;
                    }
                    IpRange range = IpRange.parse(entry);
                    if (range != null) {
                        ranges.add(range);
                    } else {
                        domains.add(entry.startsWith(".") ? entry.substring(1) : entry);
                    }
                }
            }
            return new NoProxy(all, List.copyOf(domains), List.copyOf(ranges));
        }

        boolean matches(String host) {
            if (all) {
                return true;
            }
            InetAddress address = parseLiteral(host);
            if (address != null) {
                return ranges.stream().anyMatch(range -> range.contains(address));
            }
            return domains.stream()
                    .anyMatch(domain -> host.equals(domain) || host.endsWith("." + domain));
        }
    }

    private record IpRange(byte[] network, int prefixBits) {

        static IpRange parse(String entry) {
            int slash = entry.indexOf('/');
            String literal = slash < 0 ? entry : entry.substring(0, slash);
            if (literal.startsWith("[") && literal.endsWith("]")) {
                literal = literal.substring(1, literal.length() - 1);
            }
            InetAddress address = parseLiteral(literal);
            if (address == null) {
                return null;
            }
            byte[] bytes = address.getAddress();
            int maxBits = bytes.length * 8;
            if (slash < 0) {
                return new IpRange(bytes, maxBits);
            }
            try {
                int bits = Integer.parseInt(entry.substring(slash + 1));
                return bits >= 0 && bits <= maxBits ? new IpRange(bytes, bits) : null;
            } catch (NumberFormatException e) {
                return null;
            }
        }

        boolean contains(InetAddress address) {
            byte[] candidate = address.getAddress();
            if (candidate.length != network.length) {
                return false;
            }
            int fullBytes = prefixBits / 8;
            for (int i = 0; i < fullBytes; i++) {
                if (candidate[i] != network[i]) {
                    return false;
                }
            }
            int remainingBits = prefixBits % 8;
            if (remainingBits == 0) {
                return true;
            }
            int mask = 0xFF << (8 - remainingBits);
            return (candidate[fullBytes] & mask) == (network[fullBytes] & mask);
        }
    }
}
