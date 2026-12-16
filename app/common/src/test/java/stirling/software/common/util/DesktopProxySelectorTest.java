package stirling.software.common.util;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.Proxy;
import java.net.ProxySelector;
import java.net.SocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import com.sun.net.httpserver.HttpServer;

class DesktopProxySelectorTest {

    private static final Proxy OS_PROXY = httpProxy("os-proxy.corp", 8080);

    private static final ProxySelector OS_SETTINGS =
            new ProxySelector() {
                @Override
                public List<Proxy> select(URI uri) {
                    return List.of(OS_PROXY);
                }

                @Override
                public void connectFailed(URI uri, SocketAddress address, IOException e) {}
            };

    @ParameterizedTest
    @ValueSource(
            strings = {
                "http://localhost:8080/api",
                "https://LOCALHOST/",
                "http://app.localhost/",
                "http://127.0.0.1:5001/",
                "http://127.42.0.1/",
                "http://[::1]:8080/"
            })
    void loopbackGoesDirectWhateverTheProxySettings(String url) {
        Map<String, String> env =
                Map.of("HTTP_PROXY", "http://proxy.corp:8080", "HTTPS_PROXY", "proxy.corp:8080");

        assertThat(select(env, url)).containsExactly(Proxy.NO_PROXY);
        assertThat(select(Map.of(), url)).containsExactly(Proxy.NO_PROXY);
    }

    @Test
    void usesOsSettingsWhenNoVariableIsSet() {
        assertThat(select(Map.of(), "https://raw.githubusercontent.com/x"))
                .containsExactly(OS_PROXY);
        assertThat(select(Map.of(), "http://example.com/")).containsExactly(OS_PROXY);
    }

    @Test
    void variablesWinOverOsSettingsPerScheme() {
        Map<String, String> env =
                Map.of(
                        "HTTP_PROXY", "http://plain.corp:3128",
                        "HTTPS_PROXY", "http://secure.corp:8443");

        assertThat(select(env, "http://example.com/"))
                .containsExactly(httpProxy("plain.corp", 3128));
        assertThat(select(env, "https://example.com/"))
                .containsExactly(httpProxy("secure.corp", 8443));
    }

    @Test
    void onlyHttpsProxySetLeavesHttpOnOsSettings() {
        Map<String, String> env = Map.of("HTTPS_PROXY", "http://secure.corp:8443");

        assertThat(select(env, "http://example.com/")).containsExactly(OS_PROXY);
    }

    @Test
    void allProxyIsTheFallbackForBothSchemes() {
        Map<String, String> env =
                Map.of("ALL_PROXY", "http://all.corp:8080", "HTTPS_PROXY", "http://secure.corp:1");

        assertThat(select(env, "http://example.com/")).containsExactly(httpProxy("all.corp", 8080));
        assertThat(select(env, "https://example.com/"))
                .containsExactly(httpProxy("secure.corp", 1));
    }

    @Test
    void upperCaseWinsAndLowerCaseIsReadWhenUpperIsUnsetOrBlank() {
        assertThat(
                        select(
                                Map.of(
                                        "HTTPS_PROXY", "http://upper.corp:1",
                                        "https_proxy", "http://lower.corp:2"),
                                "https://example.com/"))
                .containsExactly(httpProxy("upper.corp", 1));
        assertThat(
                        select(
                                Map.of("HTTPS_PROXY", " ", "https_proxy", "http://lower.corp:2"),
                                "https://example.com/"))
                .containsExactly(httpProxy("lower.corp", 2));
    }

    @Test
    void proxyUrlsWithoutSchemeOrPortGetHttpDefaults() {
        assertThat(select(Map.of("HTTP_PROXY", "proxy.corp:3128"), "http://example.com/"))
                .containsExactly(httpProxy("proxy.corp", 3128));
        assertThat(select(Map.of("HTTP_PROXY", "http://proxy.corp"), "http://example.com/"))
                .containsExactly(httpProxy("proxy.corp", 80));
        assertThat(select(Map.of("HTTPS_PROXY", "https://proxy.corp"), "https://example.com/"))
                .containsExactly(httpProxy("proxy.corp", 443));
    }

    @Test
    void credentialsAreLeftOutOfTheProxyAddress() {
        List<Proxy> proxies =
                select(
                        Map.of("HTTPS_PROXY", "http://user:s3cret@proxy.corp:8080/"),
                        "https://example.com/");

        assertThat(proxies).containsExactly(httpProxy("proxy.corp", 8080));
        assertThat(proxies.get(0).toString()).doesNotContain("s3cret");
    }

    @ParameterizedTest
    @ValueSource(strings = {"socks5://proxy.corp:1080", "http://", "http://bad host:80"})
    void unusableProxyValuesFallBackToOsSettings(String value) {
        assertThat(select(Map.of("HTTPS_PROXY", value), "https://example.com/"))
                .containsExactly(OS_PROXY);
    }

    @Test
    void noProxyMatchesDomainsSubdomainsAddressesAndRanges() {
        Map<String, String> env =
                Map.of(
                        "HTTPS_PROXY", "http://proxy.corp:8080",
                        "NO_PROXY",
                                "corp.example, .internal.test,10.0.0.0/8, 192.168.1.7 ,fd00::/8");

        assertThat(select(env, "https://corp.example/")).containsExactly(Proxy.NO_PROXY);
        assertThat(select(env, "https://API.corp.example/")).containsExactly(Proxy.NO_PROXY);
        assertThat(select(env, "https://internal.test/")).containsExactly(Proxy.NO_PROXY);
        assertThat(select(env, "https://a.b.internal.test/")).containsExactly(Proxy.NO_PROXY);
        assertThat(select(env, "https://10.200.3.4/")).containsExactly(Proxy.NO_PROXY);
        assertThat(select(env, "https://192.168.1.7/")).containsExactly(Proxy.NO_PROXY);
        assertThat(select(env, "https://[fd12::1]/")).containsExactly(Proxy.NO_PROXY);

        Proxy envProxy = httpProxy("proxy.corp", 8080);
        assertThat(select(env, "https://notcorp.example/")).containsExactly(envProxy);
        assertThat(select(env, "https://11.0.0.1/")).containsExactly(envProxy);
        assertThat(select(env, "https://192.168.1.8/")).containsExactly(envProxy);
    }

    @Test
    void noProxyAlsoBypassesOsSettings() {
        Map<String, String> env = Map.of("no_proxy", "corp.example");

        assertThat(select(env, "https://files.corp.example/")).containsExactly(Proxy.NO_PROXY);
        assertThat(select(env, "https://example.com/")).containsExactly(OS_PROXY);
    }

    @Test
    void noProxyStarBypassesEverything() {
        Map<String, String> env = Map.of("HTTPS_PROXY", "http://proxy.corp:8080", "NO_PROXY", "*");

        assertThat(select(env, "https://example.com/")).containsExactly(Proxy.NO_PROXY);
    }

    @Test
    void hostsWithUnderscoresAreStillMatched() {
        Map<String, String> env = Map.of("NO_PROXY", "corp.example");

        assertThat(select(env, "http://file_server.corp.example:8080/x"))
                .containsExactly(Proxy.NO_PROXY);
    }

    @Test
    void nonHttpSchemesGoDirect() {
        Map<String, String> env = Map.of("ALL_PROXY", "http://proxy.corp:8080");

        assertThat(select(env, "socket://smtp.corp.example:25")).containsExactly(Proxy.NO_PROXY);
    }

    @Test
    void installIsANoOpOutsideTheDesktopApp() {
        ProxySelector before = ProxySelector.getDefault();

        DesktopProxySelector.installIfDesktop();

        assertThat(ProxySelector.getDefault()).isSameAs(before);
    }

    @Test
    void httpClientSendsProxiedRequestsToTheProxyAndLoopbackDirect() throws Exception {
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext(
                "/",
                exchange -> {
                    byte[] body =
                            exchange.getRequestURI().toString().getBytes(StandardCharsets.UTF_8);
                    exchange.sendResponseHeaders(200, body.length);
                    exchange.getResponseBody().write(body);
                    exchange.close();
                });
        server.start();
        try {
            int port = server.getAddress().getPort();
            ProxySelector selector =
                    new DesktopProxySelector(
                            OS_SETTINGS, Map.of("HTTP_PROXY", "http://127.0.0.1:" + port));
            HttpClient client = HttpClient.newBuilder().proxy(selector).build();

            // A proxy receives the absolute URI; a direct request carries only the path.
            assertThat(get(client, "http://upstream.invalid/ping"))
                    .isEqualTo("http://upstream.invalid/ping");
            assertThat(get(client, "http://127.0.0.1:" + port + "/direct")).isEqualTo("/direct");
        } finally {
            server.stop(0);
        }
    }

    private static String get(HttpClient client, String url) throws Exception {
        return client.send(
                        HttpRequest.newBuilder(URI.create(url)).build(),
                        HttpResponse.BodyHandlers.ofString())
                .body();
    }

    private static List<Proxy> select(Map<String, String> env, String url) {
        return new DesktopProxySelector(OS_SETTINGS, env).select(URI.create(url));
    }

    private static Proxy httpProxy(String host, int port) {
        return new Proxy(Proxy.Type.HTTP, InetSocketAddress.createUnresolved(host, port));
    }
}
