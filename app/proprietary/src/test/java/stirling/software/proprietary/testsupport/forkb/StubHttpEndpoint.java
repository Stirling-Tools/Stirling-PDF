package stirling.software.proprietary.testsupport.forkb;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicInteger;

import com.sun.net.httpserver.HttpServer;

/**
 * One-path loopback HTTP stub on an ephemeral port that counts its hits (MockRestServiceServer).
 */
public final class StubHttpEndpoint implements AutoCloseable {

    private final HttpServer server;
    private final String path;
    private final AtomicInteger hits = new AtomicInteger();
    private volatile String body = "{}";
    private volatile String contentType = "application/json";

    public StubHttpEndpoint(String path) throws IOException {
        this.path = path;
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.createContext(
                path,
                exchange -> {
                    hits.incrementAndGet();
                    byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
                    exchange.getResponseHeaders().add("Content-Type", contentType);
                    exchange.sendResponseHeaders(200, bytes.length);
                    try (OutputStream out = exchange.getResponseBody()) {
                        out.write(bytes);
                    }
                });
        server.start();
    }

    public void respondWith(String body, String contentType) {
        this.body = body;
        this.contentType = contentType;
    }

    public String uri() {
        return "http://127.0.0.1:" + server.getAddress().getPort() + path;
    }

    public int hits() {
        return hits.get();
    }

    @Override
    public void close() {
        server.stop(0);
    }
}
