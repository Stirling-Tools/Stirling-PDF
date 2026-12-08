package stirling.software.saas.config;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.Map;

import io.quarkus.arc.properties.IfBuildProperty;

import jakarta.enterprise.context.ApplicationScoped;

import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

import stirling.software.common.web.HttpHeaders;
import stirling.software.common.web.HttpStatusCode;
import stirling.software.common.web.HttpStatusCodeException;
import stirling.software.common.web.ResponseEntity;

/** JSON POST client for Supabase Edge Functions, with bounded timeouts (was a RestTemplate). */
@ApplicationScoped
@IfBuildProperty(name = "stirling.flavor", stringValue = "saas")
public class SaasHttpClient {

    static final Duration CONNECT_TIMEOUT = Duration.ofSeconds(10);
    static final Duration READ_TIMEOUT = Duration.ofSeconds(30);

    private static final ObjectMapper JSON = JsonMapper.builder().build();

    private final HttpClient client;

    public SaasHttpClient() {
        this(HttpClient.newBuilder().connectTimeout(CONNECT_TIMEOUT).build());
    }

    SaasHttpClient(HttpClient client) {
        this.client = client;
    }

    /** POSTs {@code body} as JSON; a 4xx/5xx throws {@link HttpStatusCodeException}, like Spring. */
    public ResponseEntity<String> postJson(String url, Object body, HttpHeaders headers)
            throws IOException, InterruptedException {
        HttpRequest.Builder request =
                HttpRequest.newBuilder(URI.create(url))
                        .timeout(READ_TIMEOUT)
                        .POST(HttpRequest.BodyPublishers.ofString(JSON.writeValueAsString(body)));
        boolean typed = false;
        for (Map.Entry<String, List<String>> header : headers.entrySet()) {
            typed |= HttpHeaders.CONTENT_TYPE.equalsIgnoreCase(header.getKey());
            for (String value : header.getValue()) {
                request.header(header.getKey(), value);
            }
        }
        if (!typed) {
            request.header(HttpHeaders.CONTENT_TYPE, "application/json");
        }
        HttpResponse<String> response =
                client.send(request.build(), HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        HttpHeaders responseHeaders = new HttpHeaders(response.headers().map());
        HttpStatusCode status = HttpStatusCode.valueOf(response.statusCode());
        if (status.is4xxClientError() || status.is5xxServerError()) {
            byte[] bytes = response.body() == null ? null : response.body().getBytes(StandardCharsets.UTF_8);
            throw HttpStatusCodeException.of(status, null, responseHeaders, bytes, StandardCharsets.UTF_8);
        }
        return new ResponseEntity<>(response.body(), responseHeaders, response.statusCode());
    }
}
