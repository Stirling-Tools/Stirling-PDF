package stirling.software.proprietary.mcp.oauth;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;

import java.io.IOException;
import java.net.InetAddress;
import java.net.URI;
import java.net.UnknownHostException;
import java.util.List;

import org.apache.hc.client5.http.impl.classic.CloseableHttpClient;
import org.apache.hc.core5.http.message.BasicClassicHttpResponse;
import org.junit.jupiter.api.Test;

class McpMetadataHttpTest {
    @Test
    void validatesTheAddressesUsedForTheSocket() throws Exception {
        InetAddress publicAddress = InetAddress.getByName("8.8.8.8");
        InetAddress[] publicOnly = {publicAddress};
        assertArrayEquals(publicOnly, McpMetadataHttp.requirePublicAddresses(publicOnly));
        for (String privateIp :
                new String[] {"127.0.0.1", "10.0.0.1", "169.254.169.254", "::1", "fc00::1"}) {
            InetAddress[] mixed = {publicAddress, InetAddress.getByName(privateIp)};
            assertThrows(
                    UnknownHostException.class,
                    () -> McpMetadataHttp.requirePublicAddresses(mixed));
        }
    }

    @Test
    void rejectsPrivateLiteralAddressesBeforeConnecting() {
        assertThrows(
                IOException.class,
                () -> McpMetadataHttp.get(URI.create("https://127.0.0.1/client.json")));
        assertThrows(
                IOException.class,
                () -> McpMetadataHttp.get(URI.create("https://[::1]/client.json")));
        assertThrows(
                IOException.class,
                () -> McpMetadataHttp.get(URI.create("http://example.com/client.json")));
        assertThrows(
                IOException.class,
                () ->
                        McpMetadataHttp.get(
                                URI.create("https://user:password@example.com/client.json")));
    }

    @Test
    void mergesCaseInsensitiveDuplicateResponseHeaders() throws Exception {
        CloseableHttpClient client = mock(CloseableHttpClient.class);
        BasicClassicHttpResponse raw = new BasicClassicHttpResponse(200);
        raw.addHeader("Set-Cookie", "a=1");
        raw.addHeader("set-cookie", "b=2");
        raw.addHeader("Content-Type", "application/json");

        McpMetadataHttp.Response res = McpMetadataHttp.response(client, raw);
        try (var body = res.body()) {
            assertEquals(200, res.statusCode());
            assertEquals(List.of("a=1", "b=2"), res.headers().allValues("set-cookie"));
            assertEquals(
                    List.of("application/json"), res.headers().allValues("content-type"));
        }
    }
}
