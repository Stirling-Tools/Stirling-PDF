package stirling.software.proprietary.mcp.oauth;

import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.URI;
import java.net.UnknownHostException;
import java.net.http.HttpClient;
import java.net.http.HttpHeaders;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

import javax.net.ssl.SNIHostName;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLParameters;

import stirling.software.common.util.GeneralUtils;

/**
 * HTTPS metadata transport whose connection uses the same public IPs checked by its resolver.
 *
 * <p>JDK {@link HttpClient} implementation (replaces the Apache HttpClient 5 stack): each resolved
 * public address is pinned into the URI as an IP literal, SNI + endpoint identification use the
 * original hostname, and a fresh {@link SSLContext} is built per attempt — a shared context would
 * resume the previous attempt's session (the session cache is keyed by the pinned IP literal, which
 * is identical for every hostname) and skip certificate identity verification. The original {@code
 * Host} authority is restored via the restricted {@code Host} header when the JVM flag {@code
 * -Djdk.httpclient.allowRestrictedHeaders=host} is present (the Docker images set it); without the
 * flag the header is dropped and SNI still routes correctly for most endpoints.
 */
final class McpMetadataHttp {
    record Response(int statusCode, HttpHeaders headers, InputStream body) {}

    static InetAddress[] requirePublicAddresses(InetAddress[] addresses)
            throws UnknownHostException {
        if (addresses.length == 0 || addresses.length > 10)
            throw new UnknownHostException("Unsafe metadata host");
        for (InetAddress address : addresses) {
            if (address == null
                    || GeneralUtils.isDisallowedNetworkLocation(address.getHostAddress())) {
                throw new UnknownHostException("Metadata host resolves to a private address");
            }
        }
        return addresses;
    }

    static Response get(URI uri) throws IOException {
        if (!"https".equalsIgnoreCase(uri.getScheme())
                || uri.getHost() == null
                || uri.getRawUserInfo() != null) throw new IOException("Invalid metadata URL");
        String host = uri.getHost();
        InetAddress[] addresses = requirePublicAddresses(InetAddress.getAllByName(host));
        IOException failure = null;
        for (InetAddress address : addresses) {
            try {
                return send(pin(uri, address), host);
            } catch (IOException e) {
                failure = e;
            }
        }
        throw failure != null ? failure : new IOException("Metadata host did not resolve");
    }

    private static Response send(URI pinned, String originalHost) throws IOException {
        HttpClient client;
        try {
            SSLContext context = SSLContext.getInstance("TLS");
            context.init(null, null, null);
            SSLParameters parameters = context.createSSLEngine().getSSLParameters();
            parameters.setEndpointIdentificationAlgorithm("HTTPS");
            if (!isIpLiteral(originalHost)) {
                parameters.setServerNames(List.of(new SNIHostName(originalHost)));
            }
            client =
                    HttpClient.newBuilder()
                            .connectTimeout(Duration.ofSeconds(5))
                            .sslContext(context)
                            .sslParameters(parameters)
                            .followRedirects(HttpClient.Redirect.NEVER)
                            .version(HttpClient.Version.HTTP_1_1)
                            .proxy(HttpClient.Builder.NO_PROXY)
                            .build();
        } catch (Exception e) {
            throw new IOException("Failed to initialize metadata transport", e);
        }

        HttpRequest.Builder request =
                HttpRequest.newBuilder(pinned)
                        .timeout(Duration.ofSeconds(10))
                        .header("Accept", "application/json")
                        .GET();
        if (!isIpLiteral(originalHost)) {
            try {
                request.header("Host", authorityOf(pinned, originalHost));
            } catch (IllegalArgumentException ignored) {
                // -Djdk.httpclient.allowRestrictedHeaders=host not set on this JVM: the JDK
                // sends the pinned IP as Host. SNI still identifies the vhost for TLS.
            }
        }
        try {
            HttpResponse<InputStream> response =
                    client.send(request.build(), HttpResponse.BodyHandlers.ofInputStream());
            return response(client, response);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            client.shutdownNow();
            throw new IOException(e);
        } catch (IOException | RuntimeException e) {
            client.shutdownNow();
            throw e;
        }
    }

    /** The body owns the per-request client; closing aborts unread data instead of draining it. */
    static Response response(HttpClient client, HttpResponse<InputStream> response) {
        Map<String, List<String>> headers = new TreeMap<>(String.CASE_INSENSITIVE_ORDER);
        response.headers().map().forEach((name, values) -> headers.put(name, List.copyOf(values)));
        InputStream body =
                response.body() == null ? InputStream.nullInputStream() : response.body();
        return new Response(
                response.statusCode(),
                HttpHeaders.of(headers, (name, value) -> true),
                new FilterInputStream(body) {
                    @Override
                    public void close() throws IOException {
                        // shutdownNow, not close(): HttpClient.close() awaits graceful
                        // termination (up to a day); the caller abandons unread bodies.
                        client.shutdownNow();
                        super.close();
                    }
                });
    }

    private static URI pin(URI uri, InetAddress address) {
        String host = address.getHostAddress();
        String literal = host.contains(":") ? "[" + host + "]" : host;
        StringBuilder url = new StringBuilder();
        url.append(uri.getScheme()).append("://").append(literal);
        if (uri.getPort() != -1) {
            url.append(':').append(uri.getPort());
        }
        String path = uri.getRawPath();
        url.append(path == null || path.isEmpty() ? "/" : path);
        if (uri.getRawQuery() != null) {
            url.append('?').append(uri.getRawQuery());
        }
        return URI.create(url.toString());
    }

    private static String authorityOf(URI pinned, String originalHost) {
        // Host header = original host[:port]; port comes from the pinned URI (same port).
        return pinned.getPort() != -1 ? originalHost + ":" + pinned.getPort() : originalHost;
    }

    private static boolean isIpLiteral(String host) {
        if (host.contains(":")) {
            return true;
        }
        return host.matches("\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}");
    }
}
