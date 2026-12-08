package stirling.software.proprietary.cluster.valkey;

import java.net.URI;
import java.net.URISyntaxException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import org.apache.commons.pool2.impl.GenericObjectPoolConfig;

import io.lettuce.core.AbstractRedisClient;
import io.lettuce.core.ClientOptions;
import io.lettuce.core.RedisClient;
import io.lettuce.core.RedisCommandExecutionException;
import io.lettuce.core.RedisURI;
import io.lettuce.core.SslVerifyMode;
import io.lettuce.core.TimeoutOptions;
import io.lettuce.core.api.StatefulConnection;
import io.lettuce.core.cluster.ClusterClientOptions;
import io.lettuce.core.cluster.ClusterTopologyRefreshOptions;
import io.lettuce.core.cluster.RedisClusterClient;
import io.lettuce.core.cluster.api.sync.RedisClusterCommands;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.cluster.HostPort;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.ApplicationProperties.Cluster;
import stirling.software.common.model.ApplicationProperties.Cluster.Valkey;

/**
 * Builds the Lettuce client for {@code cluster.backplane=valkey} from {@code cluster.valkey.*}. Not
 * a bean: {@link ValkeyBackplaneConfiguration} owns the single instance and its lifecycle.
 */
@Slf4j
@RequiredArgsConstructor
public class ValkeyConnectionConfiguration {

    /** Command name in a NOPERM reply; the key-permission variant quotes nothing. */
    private static final java.util.regex.Pattern NOPERM_COMMAND =
            java.util.regex.Pattern.compile("run the '([^']+)'");

    /** Valkey rejects a client name outside printable ASCII, space included, during HELLO. */
    private static final java.util.regex.Pattern UNSAFE_CLIENT_NAME =
            java.util.regex.Pattern.compile("[^\\x21-\\x7e]");

    private static final int BOOT_PROBE_ATTEMPTS = 10;

    private final ApplicationProperties applicationProperties;

    /** Client-side settings applied to every URI (data nodes and sentinels alike). */
    record ClientSettings(
            boolean tls,
            SslVerifyMode verifyMode,
            String clientName,
            Duration commandTimeout,
            GenericObjectPoolConfig<StatefulConnection<String, String>> poolConfig,
            ClientOptions clientOptions) {

        boolean pooled() {
            return poolConfig != null;
        }
    }

    /** Builds the client, then runs the boot handshake; the caller owns (and closes) it. */
    public ValkeyTemplate connect() {
        Cluster cluster = applicationProperties.getCluster();
        Valkey valkey = cluster.getValkey();
        Valkey.ValkeyMode mode = valkey.resolvedMode();
        // Only standalone reads the URL; sentinel/cluster take endpoints and credentials from
        // their own properties so there is one obvious source of truth per mode.
        Endpoint endpoint = mode == Valkey.ValkeyMode.STANDALONE ? parseUrl(valkey.getUrl()) : null;
        Valkey.Tls tlsProps = valkey.getTls();
        // tls.enabled is OR-ed with the url scheme, never overridden by it.
        boolean tls = tlsProps.isEnabled() || (endpoint != null && endpoint.tls());
        guardIgnoredUrl(valkey, mode, tls);
        String username =
                firstNonBlank(valkey.getUsername(), endpoint == null ? null : endpoint.username());
        String password =
                firstNonBlank(valkey.getPassword(), endpoint == null ? null : endpoint.password());
        String clientName = resolveClientName(cluster);

        ClientSettings settings =
                buildClientConfiguration(
                        tls,
                        tlsProps.isSkipCertVerification(),
                        clientName,
                        Duration.ofMillis(valkey.getCommandTimeoutMs()),
                        valkey.getPool(),
                        mode,
                        Duration.ofMillis(valkey.getTopologyRefreshMs()),
                        valkey.getMaxRedirects());

        AbstractRedisClient client =
                switch (mode) {
                    case STANDALONE ->
                            redisClient(
                                    applySettings(
                                            standaloneConfiguration(endpoint, username, password),
                                            settings),
                                    settings);
                    case SENTINEL ->
                            redisClient(
                                    applySettings(
                                            sentinelConfiguration(valkey, username, password),
                                            settings),
                                    settings);
                    case CLUSTER -> {
                        List<RedisURI> uris = clusterConfiguration(valkey, username, password);
                        uris.forEach(u -> applySettings(u, settings));
                        RedisClusterClient c = RedisClusterClient.create(uris);
                        c.setOptions((ClusterClientOptions) settings.clientOptions());
                        yield c;
                    }
                };
        ValkeyTemplate template = new ValkeyTemplate(client, settings.poolConfig());
        // Eager handshake with retry tolerates docker-compose DNS races; fails boot loudly
        // if Valkey is genuinely unreachable.
        String target = describeTarget(mode, endpoint, valkey);
        eagerHandshake(template, target, tls, mode == Valkey.ValkeyMode.CLUSTER, clientName);
        log.info(
                "Valkey connection configured: mode={} endpoints={} tls={} verifyPeer={} pooled={}"
                        + " clientName={}",
                mode,
                target,
                tls,
                tls ? settings.verifyMode() : "n/a",
                settings.pooled(),
                clientName == null ? "disabled (no CLIENT SETNAME)" : clientName);
        return template;
    }

    private static RedisClient redisClient(RedisURI uri, ClientSettings settings) {
        RedisClient c = RedisClient.create(uri);
        c.setOptions(settings.clientOptions());
        return c;
    }

    /** Mirrors Spring's applyToAll: TLS, peer check, name and timeout reach sentinels too. */
    static RedisURI applySettings(RedisURI uri, ClientSettings settings) {
        applyToOne(uri, settings);
        for (RedisURI sentinel : uri.getSentinels()) {
            applyToOne(sentinel, settings);
        }
        return uri;
    }

    private static void applyToOne(RedisURI uri, ClientSettings settings) {
        if (settings.clientName() != null) {
            uri.setClientName(settings.clientName());
        }
        uri.setSsl(settings.tls());
        uri.setVerifyPeer(settings.verifyMode());
        uri.setTimeout(settings.commandTimeout());
    }

    /**
     * Sentinel/cluster ignore {@code cluster.valkey.url}; a dropped {@code rediss://} would
     * silently downgrade TLS to plaintext, so that combination refuses boot (userinfo only warns).
     */
    static void guardIgnoredUrl(Valkey valkey, Valkey.ValkeyMode mode, boolean tls) {
        if (mode == Valkey.ValkeyMode.STANDALONE || !isSet(valkey.getUrl())) {
            return;
        }
        URI uri;
        try {
            uri = new URI(valkey.getUrl().trim());
        } catch (URISyntaxException ex) {
            log.warn("cluster.valkey.url is ignored in {} mode and is not a valid URI", mode);
            return;
        }
        if (!tls && "rediss".equalsIgnoreCase(uri.getScheme())) {
            throw new IllegalStateException(
                    "cluster.valkey.url uses rediss:// (TLS) but cluster.valkey.mode="
                            + mode.name().toLowerCase(java.util.Locale.ROOT)
                            + " ignores the url and cluster.valkey.tls.enabled is false. Refusing"
                            + " to connect in plaintext. Set cluster.valkey.tls.enabled=true, or"
                            + " clear cluster.valkey.url if plaintext is intended.");
        }
        if (isSet(uri.getUserInfo())) {
            log.warn(
                    "cluster.valkey.url carries credentials but mode={} ignores the url - set"
                            + " cluster.valkey.username/password (and sentinel.password) instead",
                    mode);
        }
        int database = databaseOrZero(uri.getPath());
        if (database != 0) {
            // The database index is the only keyspace isolation there is, so falling back to 0
            // would merge this deployment's node registry with whatever else shares the server.
            throw new IllegalStateException(
                    "cluster.valkey.url selects database "
                            + database
                            + " but mode="
                            + mode.name().toLowerCase(java.util.Locale.ROOT)
                            + " ignores the url and would use database 0. Database selection works"
                            + " in standalone mode only.");
        }
    }

    static RedisURI standaloneConfiguration(Endpoint endpoint, String username, String password) {
        RedisURI.Builder b = RedisURI.Builder.redis(endpoint.host(), endpoint.port());
        // The database is the only isolation between two deployments sharing one Valkey.
        b.withDatabase(endpoint.database());
        applyAuth(b, username, password);
        return b.build();
    }

    static RedisURI sentinelConfiguration(Valkey valkey, String username, String password) {
        RedisURI.Builder b =
                RedisURI.builder().withSentinelMasterId(valkey.getSentinel().getMaster().trim());
        for (String node : valkey.getSentinel().getNodes()) {
            HostPort e = HostPort.parse(node, "cluster.valkey.sentinel.nodes", "sentinel-1:26379");
            RedisURI.Builder s = RedisURI.Builder.redis(e.host(), e.port());
            // Sentinel AUTH is separate from data-node AUTH - the commonest sentinel
            // misconfiguration.
            applyAuth(
                    s,
                    isSet(valkey.getSentinel().getUsername())
                            ? valkey.getSentinel().getUsername()
                            : null,
                    isSet(valkey.getSentinel().getPassword())
                            ? valkey.getSentinel().getPassword()
                            : null);
            b.withSentinel(s.build());
        }
        applyAuth(b, username, password);
        return b.build();
    }

    static List<RedisURI> clusterConfiguration(Valkey valkey, String username, String password) {
        List<RedisURI> uris = new ArrayList<>();
        for (String node : valkey.getNodes()) {
            HostPort e = HostPort.parse(node, "cluster.valkey.nodes", "valkey-1:6379");
            RedisURI.Builder b = RedisURI.Builder.redis(e.host(), e.port());
            applyAuth(b, username, password);
            uris.add(b.build());
        }
        return uris;
    }

    /** Lettuce only AUTHs with a password; a username alone is ignored, as it was under Spring. */
    private static void applyAuth(RedisURI.Builder b, String username, String password) {
        if (password == null) {
            return;
        }
        if (username != null) {
            b.withAuthentication(username, password.toCharArray());
        } else {
            b.withPassword(password.toCharArray());
        }
    }

    /** Parsed connection endpoint; username/password are null when absent. */
    record Endpoint(
            String host, int port, boolean tls, String username, String password, int database) {}

    /**
     * Reserved chars in the password ({@code @ : / # ?}) must be percent-encoded - {@link URI}
     * otherwise parses them structurally (e.g. {@code #} starts the fragment).
     */
    static Endpoint parseUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.isBlank()) {
            throw new IllegalStateException("cluster.valkey.url must be set when backplane=valkey");
        }
        // A .env line or YAML block scalar leaves a trailing newline that URI rejects.
        String url = rawUrl.trim();
        URI uri;
        try {
            uri = new URI(url);
        } catch (URISyntaxException ex) {
            // Never attach ex: its own message echoes the url, credentials included.
            throw new IllegalStateException(
                    "cluster.valkey.url is not a valid URI: "
                            + redactUserInfo(url)
                            + " ("
                            + ex.getReason()
                            + (ex.getIndex() >= 0 ? " at index " + ex.getIndex() : "")
                            + ")");
        }
        String host = uri.getHost();
        if (host == null || host.isBlank()) {
            throw new IllegalStateException(
                    "cluster.valkey.url has no host: "
                            + redactUserInfo(url)
                            + " (expected redis://[user:password@]host[:port][/database])");
        }
        boolean tls = "rediss".equalsIgnoreCase(uri.getScheme());
        int port = uri.getPort() <= 0 ? 6379 : uri.getPort();
        String username = null;
        String password = null;
        String userInfo = uri.getUserInfo();
        if (userInfo != null) {
            String[] parts = userInfo.split(":", 2);
            if (parts.length == 2) {
                username = parts[0].isEmpty() ? null : parts[0];
                password = parts[1];
            } else if (!parts[0].isBlank()) {
                password = parts[0];
            }
        }
        int database;
        try {
            database = parseDatabaseSegment(uri.getPath());
        } catch (NumberFormatException ex) {
            throw new IllegalStateException(
                    "cluster.valkey.url has an invalid database index: "
                            + redactUserInfo(url)
                            + " (the path must be a non-negative integer, e.g."
                            + " redis://valkey:6379/2)");
        }
        return new Endpoint(host, port, tls, username, password, database);
    }

    /**
     * The path is the database index (as in {@code spring.data.redis.url}), so an operator copying
     * that syntax must not be silently downgraded to database 0.
     */
    private static int parseDatabaseSegment(String path) {
        if (path == null || path.isBlank() || "/".equals(path)) {
            return 0;
        }
        int database = Integer.parseInt(path.startsWith("/") ? path.substring(1) : path);
        if (database < 0) {
            throw new NumberFormatException("negative database index " + database);
        }
        return database;
    }

    /** Lenient variant: the ignored-url guard must never fail boot over an unused database. */
    private static int databaseOrZero(String path) {
        try {
            return parseDatabaseSegment(path);
        } catch (NumberFormatException ex) {
            return 0;
        }
    }

    /**
     * Masks {@code user:password@} so a url can be named in an error. Bounded to the authority: an
     * unbounded lastIndexOf('@') would mangle {@code redis://valkey:6379/0?tag=a@b}.
     */
    static String redactUserInfo(String url) {
        if (url == null) {
            return null;
        }
        int slashes = url.indexOf("//");
        if (slashes < 0) {
            return url;
        }
        int start = slashes + 2;
        int end = url.length();
        for (int i = start; i < url.length(); i++) {
            char c = url.charAt(i);
            if (c == '/' || c == '?' || c == '#') {
                end = i;
                break;
            }
        }
        int at = end == start ? -1 : url.lastIndexOf('@', end - 1);
        if (at < start) {
            return url;
        }
        return url.substring(0, start) + "****" + url.substring(at);
    }

    /**
     * Package-private for testing. Peer verification is pinned to FULL explicitly so a Lettuce
     * default change cannot silently weaken the TLS handshake. skipCertVerification is dev-only.
     */
    static ClientSettings buildClientConfiguration(
            boolean tls,
            boolean skipCertVerification,
            String clientName,
            Duration commandTimeout,
            Valkey.Pool pool,
            Valkey.ValkeyMode mode,
            Duration topologyRefresh,
            int maxRedirects) {
        // Lettuce defaults to 60s; unbounded, a slow Valkey stalls hot-path calls and exhausts
        // request threads. All backplane ops are single non-blocking commands, so short is safe.
        ClientOptions options =
                mode == Valkey.ValkeyMode.CLUSTER
                        ? clusterClientOptions(topologyRefresh, maxRedirects)
                        : ClientOptions.builder().timeoutOptions(TimeoutOptions.enabled()).build();
        SslVerifyMode verifyMode = SslVerifyMode.FULL;
        if (tls && skipCertVerification) {
            verifyMode = SslVerifyMode.NONE;
            log.warn(
                    "Valkey TLS hostname/chain verification DISABLED via"
                            + " cluster.valkey.tls.skip-cert-verification=true"
                            + " - insecure, dev-only");
        }
        // CLIENT SETNAME attributes load per node; null = opted out (see resolveClientName).
        return new ClientSettings(
                tls,
                verifyMode,
                clientName,
                commandTimeout,
                pool.isEnabled() ? toPoolConfig(pool) : null,
                options);
    }

    static <T extends StatefulConnection<?, ?>> GenericObjectPoolConfig<T> toPoolConfig(
            Valkey.Pool pool) {
        GenericObjectPoolConfig<T> cfg = new GenericObjectPoolConfig<>();
        cfg.setMaxTotal(pool.getMaxActive());
        cfg.setMaxIdle(pool.getMaxIdle());
        cfg.setMinIdle(pool.getMinIdle());
        cfg.setMaxWait(Duration.ofMillis(pool.getMaxWaitMillis()));
        // Local isOpen() check, no round trip: it only rejects already-closed connections. Lettuce
        // auto-reconnect means a stale post-failover connection can still report open and be lent.
        cfg.setTestOnBorrow(pool.isTestOnBorrow());
        cfg.setTestWhileIdle(false);
        // minIdle and idle eviction are inert unless the evictor thread actually runs.
        cfg.setTimeBetweenEvictionRuns(Duration.ofMillis(pool.getTimeBetweenEvictionRunsMillis()));
        cfg.setJmxEnabled(false);
        return cfg;
    }

    static ClusterClientOptions clusterClientOptions(Duration topologyRefresh) {
        return clusterClientOptions(topologyRefresh, 3);
    }

    static ClusterClientOptions clusterClientOptions(Duration topologyRefresh, int maxRedirects) {
        // Without adaptive triggers the client keeps hammering a demoted master for up to a
        // full refresh period after a failover; periodic refresh alone is not enough.
        ClusterTopologyRefreshOptions topology =
                ClusterTopologyRefreshOptions.builder()
                        .enablePeriodicRefresh(topologyRefresh)
                        .enableAllAdaptiveRefreshTriggers()
                        .adaptiveRefreshTriggersTimeout(topologyRefresh)
                        .dynamicRefreshSources(true)
                        .closeStaleConnections(true)
                        .build();
        return ClusterClientOptions.builder()
                .topologyRefreshOptions(topology)
                .validateClusterNodeMembership(true)
                .maxRedirects(maxRedirects)
                .build();
    }

    /**
     * Blank = {@code stirling-} + node name; off/none/disabled = null. A missing SETNAME ACL
     * refuses nothing (RESP3 folds it into HELLO, RESP2 swallows it); a name Valkey rejects does.
     */
    static String resolveClientName(Cluster cluster) {
        String configured = cluster.getValkey().getClientName();
        if (!isSet(configured)) {
            return sanitiseClientName("stirling-" + cluster.resolvedNodeName(), "cluster.node.id");
        }
        String trimmed = configured.trim();
        return isClientNameOptOut(trimmed)
                ? null
                : sanitiseClientName(trimmed, "cluster.valkey.clientName");
    }

    private static String sanitiseClientName(String name, String source) {
        String safe = UNSAFE_CLIENT_NAME.matcher(name).replaceAll("-");
        if (!safe.equals(name)) {
            log.warn(
                    "Valkey client name from {} contains characters Valkey refuses in the"
                            + " handshake; using '{}' instead of '{}'",
                    source,
                    safe,
                    name);
        }
        return safe;
    }

    private static boolean isClientNameOptOut(String value) {
        String lower = value.toLowerCase(java.util.Locale.ROOT);
        return "off".equals(lower) || "none".equals(lower) || "disabled".equals(lower);
    }

    private static boolean isSet(String v) {
        return v != null && !v.isBlank();
    }

    private static String firstNonBlank(String preferred, String fallback) {
        if (isSet(preferred)) {
            return preferred;
        }
        return isSet(fallback) ? fallback : null;
    }

    static String describeTarget(Valkey.ValkeyMode mode, Endpoint endpoint, Valkey valkey) {
        return switch (mode) {
            // Database only when non-zero: the boot log stays host:port for the common case.
            case STANDALONE ->
                    endpoint.host()
                            + ":"
                            + endpoint.port()
                            + (endpoint.database() == 0 ? "" : "/" + endpoint.database());
            case SENTINEL ->
                    "sentinels="
                            + String.join(",", valkey.getSentinel().getNodes())
                            + " master="
                            + valkey.getSentinel().getMaster();
            case CLUSTER -> "nodes=" + String.join(",", valkey.getNodes());
        };
    }

    /**
     * 10 x 3s = 30s boot-time retry. Auth failures (WRONGPASS/NOAUTH/NOPERM) short-circuit
     * immediately; only transport errors get the loop. Package-private for testing.
     */
    static void eagerHandshake(
            ValkeyTemplate template,
            String target,
            boolean tls,
            boolean clusterMode,
            String clientName) {
        // Single-key EXISTS, not PING: a PING fanned out across a cluster fails if any one node
        // is down, which would refuse boot on a healthy cluster.
        String probeKey = "stirling:health:boot:" + (clientName == null ? "unnamed" : clientName);
        RuntimeException last = null;
        int attempt = 0;
        while (attempt < BOOT_PROBE_ATTEMPTS) {
            attempt++;
            try {
                // The shared connection opens lazily here and is not cached on failure.
                template.execute(
                        c -> {
                            if (c.exists(probeKey) == null) {
                                throw new IllegalStateException(
                                        "Valkey EXISTS probe returned no reply");
                            }
                            if (clusterMode) {
                                assertClusterServesSlots(c);
                            }
                            warnOnEvictionPolicy(c);
                            return null;
                        });
                if (attempt > 1) {
                    log.info("Valkey reachable after {} attempts", attempt);
                }
                return;
            } catch (RuntimeException ex) {
                if (isAuthFailure(ex)) {
                    template.close();
                    throw new IllegalStateException(authFailureMessage(ex, target, tls), ex);
                }
                last = ex;
                log.warn(
                        "Valkey probe attempt {}/{} failed ({}, tls={}): {}",
                        attempt,
                        BOOT_PROBE_ATTEMPTS,
                        target,
                        tls,
                        ex.getMessage());
                // No backoff after the final attempt: it would only delay the throw below.
                if (attempt < BOOT_PROBE_ATTEMPTS) {
                    try {
                        Thread.sleep(3000);
                    } catch (InterruptedException ie) {
                        // Close first: an armed interrupt aborts Lettuce's shutdown await and
                        // leaks the client resources.
                        template.close();
                        Thread.currentThread().interrupt();
                        throw new IllegalStateException(
                                unreachableMessage(attempt, target, tls, last), last);
                    }
                }
            }
        }
        template.close();
        throw new IllegalStateException(unreachableMessage(attempt, target, tls, last), last);
    }

    /**
     * Every backplane key has a TTL, so an evicted lock silently breaks mutual exclusion. Warn
     * only: {@code CONFIG GET} is commonly ACL-denied on managed Valkey.
     */
    static void warnOnEvictionPolicy(RedisClusterCommands<String, String> commands) {
        String policy;
        try {
            Map<String, String> config = commands.configGet("maxmemory-policy");
            policy = config == null ? null : config.get("maxmemory-policy");
        } catch (RuntimeException ex) {
            log.debug("Could not read maxmemory-policy (often ACL-denied): {}", ex.getMessage());
            return;
        }
        if (policy == null || policy.isBlank() || "noeviction".equalsIgnoreCase(policy.trim())) {
            return;
        }
        log.warn(
                "Valkey maxmemory-policy is '{}'; set it to noeviction or memory pressure can evict"
                        + " live locks and node registrations.",
                policy);
    }

    private static String unreachableMessage(
            int attempts, String target, boolean tls, RuntimeException last) {
        return "Valkey unreachable at boot after "
                + attempts
                + " attempts ("
                + target
                + ", tls="
                + tls
                + "): "
                + (last == null ? "no detail" : last.getMessage());
    }

    /**
     * A cluster answers commands long before it covers all 16384 slots; boot must wait for both.
     */
    static void assertClusterServesSlots(RedisClusterCommands<String, String> commands) {
        String info = commands.clusterInfo();
        String state = clusterInfoField(info, "cluster_state");
        if (!"ok".equalsIgnoreCase(state)) {
            throw new IllegalStateException(
                    "Valkey cluster_state is not ok (cluster is not serving all slots yet)");
        }
        String slotsOk = clusterInfoField(info, "cluster_slots_ok");
        if (slotsOk != null) {
            long slots;
            try {
                slots = Long.parseLong(slotsOk);
            } catch (NumberFormatException ex) {
                return;
            }
            if (slots < 16384L) {
                throw new IllegalStateException(
                        "Valkey cluster covers only " + slots + "/16384 slots");
            }
        }
    }

    private static String clusterInfoField(String info, String field) {
        if (info == null) {
            return null;
        }
        for (String line : info.split("\r?\n")) {
            int colon = line.indexOf(':');
            if (colon > 0 && line.substring(0, colon).trim().equals(field)) {
                return line.substring(colon + 1).trim();
            }
        }
        return null;
    }

    /**
     * NOPERM means the credentials were accepted and the ACL user lacks a command or key
     * permission, so the message must not send operators hunting a password problem.
     */
    static String authFailureMessage(Throwable ex, String target, boolean tls) {
        String reply = rootAuthMessage(ex);
        String where = target + " (tls=" + tls + "): " + reply;
        if (!isPermissionFailure(ex)) {
            return "Valkey authentication failed for "
                    + where
                    + ". Check cluster.valkey credentials (username/password,"
                    + " sentinel.password).";
        }
        String command = refusedCommand(reply);
        return "Valkey ACL refused a command for "
                + where
                + ". Credentials were accepted; grant"
                + (command == null ? "" : " '+" + command + "' plus")
                + " EXISTS and read/write on 'stirling:*'.";
    }

    /** NOPERM only - a permitted-command/key problem, distinct from bad credentials. */
    static boolean isPermissionFailure(Throwable t) {
        for (Throwable cur = t; cur != null; cur = cur.getCause()) {
            if (startsWithToken(cur.getMessage(), "NOPERM")) {
                return true;
            }
            if (cur.getCause() == cur) {
                break;
            }
        }
        return false;
    }

    private static String refusedCommand(String reply) {
        if (reply == null) {
            return null;
        }
        java.util.regex.Matcher m = NOPERM_COMMAND.matcher(reply);
        return m.find() ? m.group(1) : null;
    }

    /**
     * WRONGPASS/NOAUTH/NOPERM are all unrecoverable at boot, so they share this fast-fail path.
     * Lettuce has no typed auth exception, hence the text match.
     */
    static boolean isAuthFailure(Throwable t) {
        for (Throwable cur = t; cur != null; cur = cur.getCause()) {
            if (cur instanceof RedisCommandExecutionException && hasAuthPrefix(cur.getMessage())) {
                return true;
            }
            if (hasAuthPrefix(cur.getMessage())) {
                return true;
            }
            if (cur.getCause() == cur) {
                break;
            }
        }
        return false;
    }

    private static boolean hasAuthPrefix(String message) {
        return startsWithToken(message, "WRONGPASS")
                || startsWithToken(message, "NOAUTH")
                || startsWithToken(message, "NOPERM");
    }

    private static boolean startsWithToken(String message, String token) {
        return message != null
                && message.toUpperCase(java.util.Locale.ROOT).stripLeading().startsWith(token);
    }

    private static String rootAuthMessage(Throwable t) {
        for (Throwable cur = t; cur != null; cur = cur.getCause()) {
            if (cur instanceof RedisCommandExecutionException && cur.getMessage() != null) {
                return cur.getMessage();
            }
            if (cur.getCause() == cur) {
                break;
            }
        }
        return t.getMessage();
    }
}
