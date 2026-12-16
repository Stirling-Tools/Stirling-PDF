package stirling.software.proprietary.security.oauth2;

import java.util.LinkedHashMap;

import org.apache.hc.client5.http.entity.DeflateInputStreamFactory;
import org.apache.hc.client5.http.entity.GZIPInputStreamFactory;
import org.apache.hc.client5.http.entity.InputStreamFactory;
import org.apache.hc.client5.http.impl.classic.HttpClients;
import org.springframework.http.client.HttpComponentsClientHttpRequestFactory;
import org.springframework.http.converter.FormHttpMessageConverter;
import org.springframework.security.oauth2.client.endpoint.OAuth2AccessTokenResponseClient;
import org.springframework.security.oauth2.client.endpoint.OAuth2AuthorizationCodeGrantRequest;
import org.springframework.security.oauth2.client.endpoint.RestClientAuthorizationCodeTokenResponseClient;
import org.springframework.security.oauth2.client.http.OAuth2ErrorResponseErrorHandler;
import org.springframework.security.oauth2.core.OAuth2AuthorizationException;
import org.springframework.security.oauth2.core.endpoint.OAuth2AccessTokenResponse;
import org.springframework.security.oauth2.core.http.converter.OAuth2AccessTokenResponseHttpMessageConverter;
import org.springframework.web.client.RestClient;

import lombok.extern.slf4j.Slf4j;

/** Outbound HTTP for identity-provider calls, limited to gzip and deflate responses. */
@Slf4j
public final class IdpHttpClient {

    private IdpHttpClient() {}

    // brotli dec 0.1.2 on the classpath truncates br bodies after a one-byte read (#9033).
    public static LinkedHashMap<String, InputStreamFactory> contentDecoders() {
        LinkedHashMap<String, InputStreamFactory> decoders = new LinkedHashMap<>();
        decoders.put("gzip", GZIPInputStreamFactory.getInstance());
        decoders.put("x-gzip", GZIPInputStreamFactory.getInstance());
        decoders.put("deflate", DeflateInputStreamFactory.getInstance());
        return decoders;
    }

    /** Spring Security's default token client, minus Brotli, logging why an exchange failed. */
    public static OAuth2AccessTokenResponseClient<OAuth2AuthorizationCodeGrantRequest>
            authorizationCodeTokenClient(boolean debugLogging) {
        TokenResponseDiagnostics diagnostics = new TokenResponseDiagnostics();
        var httpClient =
                HttpClients.custom()
                        .useSystemProperties()
                        .setContentDecoderRegistry(contentDecoders())
                        .addResponseInterceptorFirst(diagnostics)
                        .build();
        RestClient restClient =
                RestClient.builder()
                        .requestFactory(new HttpComponentsClientHttpRequestFactory(httpClient))
                        .requestInterceptor(diagnostics)
                        .configureMessageConverters(
                                converters ->
                                        converters
                                                .addCustomConverter(new FormHttpMessageConverter())
                                                .addCustomConverter(
                                                        new OAuth2AccessTokenResponseHttpMessageConverter()))
                        .defaultStatusHandler(new OAuth2ErrorResponseErrorHandler())
                        .build();
        RestClientAuthorizationCodeTokenResponseClient client =
                new RestClientAuthorizationCodeTokenResponseClient();
        client.setRestClient(restClient);
        return request -> exchange(client, diagnostics, request, debugLogging);
    }

    private static OAuth2AccessTokenResponse exchange(
            RestClientAuthorizationCodeTokenResponseClient client,
            TokenResponseDiagnostics diagnostics,
            OAuth2AuthorizationCodeGrantRequest request,
            boolean debugLogging) {
        String registrationId = request.getClientRegistration().getRegistrationId();
        String tokenUri = request.getClientRegistration().getProviderDetails().getTokenUri();
        try {
            OAuth2AccessTokenResponse response = client.getTokenResponse(request);
            if (debugLogging) {
                log.info(
                        "OAuth2 token exchange for '{}' at {} succeeded: {}",
                        registrationId,
                        tokenUri,
                        diagnostics.describe());
            }
            return response;
        } catch (RuntimeException e) {
            log.warn(
                    "OAuth2 token exchange for '{}' at {} failed ({}): {}",
                    registrationId,
                    tokenUri,
                    failureSummary(e),
                    diagnostics.describe());
            throw e;
        } finally {
            diagnostics.clear();
        }
    }

    // Free-form messages can echo the IdP's error_description, so only the class and code are
    // logged.
    private static String failureSummary(RuntimeException error) {
        Throwable root = error;
        while (root.getCause() != null && root.getCause() != root) {
            root = root.getCause();
        }
        String summary = root.getClass().getSimpleName();
        if (error instanceof OAuth2AuthorizationException authorizationError) {
            summary += ", error=" + authorizationError.getError().getErrorCode();
        }
        return summary;
    }
}
