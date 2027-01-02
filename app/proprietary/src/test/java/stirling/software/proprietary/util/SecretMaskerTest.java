package stirling.software.proprietary.util;

import static org.junit.jupiter.api.Assertions.*;

import java.io.OutputStream;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.WritableResource;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.web.multipart.MultipartFile;

import stirling.software.proprietary.serverregistration.ServerRegistrationProtocol;

/**
 * Unit tests for {@link SecretMasker}.
 *
 * <p>Assumptions: - Key matching is case-insensitive via the pattern in SENSITIVE. - If the key
 * matches a sensitive pattern, the value is replaced with SecretMasker.REDACTED. - Nested maps and
 * lists are searched recursively. - Null maps and null values are ignored or returned as null. -
 * Non-sensitive keys/values remain unchanged.
 */
class SecretMaskerTest {

    @Test
    void masksNestedArgumentsWithoutRequiringStringMapKeys() {
        var input = Map.of(1, Map.of("sourcePassword", "private-value"));

        assertEquals(
                Map.of(1, Map.of("sourcePassword", SecretMasker.REDACTED)),
                SecretMasker.maskValue("request", input));
    }

    @Test
    @SuppressWarnings("unchecked")
    void masksLicenseProofInRegistrationRequest() {
        var request =
                new ServerRegistrationProtocol.RegistrationRequest(
                        UUID.fromString("00000000-0000-0000-0000-000000000001"),
                        "raw-premium-key",
                        "fingerprint",
                        "a".repeat(43),
                        new ServerRegistrationProtocol.Report(1L, 5L, "3.0.0", 1));

        var masked = (Map<String, Object>) SecretMasker.maskValue("request", request);

        assertEquals(SecretMasker.REDACTED, masked.get("licenseProof"));
        assertEquals(SecretMasker.REDACTED, masked.get("registrationSecret"));
        assertEquals("fingerprint", masked.get("machineFingerprint"));
        assertEquals(
                "00000000-0000-0000-0000-000000000001",
                String.valueOf(masked.get("installationId")));
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "password",
                "arg_password",
                "ownerPassword",
                "sourcePassword",
                "retainedOpeningPassword",
                "arg_sourcePassword"
            })
    void masksPasswordFieldsIncludingAuditPrefixes(String field) {
        var input = Map.<String, Object>of(field, "private-value", "keyLength", 256);

        var masked = SecretMasker.mask(input);

        assertEquals(SecretMasker.REDACTED, masked.get(field));
        assertEquals(256, masked.get("keyLength"));
        assertEquals("private-value", input.get(field));
    }

    @Nested
    @DisplayName("mask(Map<String,Object>) method")
    class MaskMethod {

        @Test
        @DisplayName("should return null when input map is null")
        void shouldReturnNullWhenInputIsNull() {
            assertNull(SecretMasker.mask(null));
        }

        @Test
        @DisplayName("should mask simple sensitive keys at root level")
        void shouldMaskSimpleSensitiveKeys() {
            Map<String, Object> input =
                    Map.of(
                            "password", "mySecret",
                            "username", "john");

            Map<String, Object> result = SecretMasker.mask(input);

            assertEquals(SecretMasker.REDACTED, result.get("password"));
            assertEquals("john", result.get("username"));
        }

        @Test
        @DisplayName("should mask snake_case OAuth keys but not lookalike words")
        void shouldMaskSnakeCaseOAuthKeys() {
            Map<String, Object> result =
                    SecretMasker.mask(
                            Map.of(
                                    "refresh_token", "r",
                                    "code_verifier", "v",
                                    "client_secret", "s",
                                    "accessToken", "a",
                                    "author", "kept"));

            assertEquals(SecretMasker.REDACTED, result.get("refresh_token"));
            assertEquals(SecretMasker.REDACTED, result.get("code_verifier"));
            assertEquals(SecretMasker.REDACTED, result.get("client_secret"));
            assertEquals(SecretMasker.REDACTED, result.get("accessToken"));
            assertEquals("kept", result.get("author"));
        }

        @Test
        @DisplayName("should mask camelCase token names nested in form params")
        void shouldMaskCamelCaseTokenSuffix() {
            Map<String, Object> result =
                    SecretMasker.mask(
                            Map.of(
                                    "formParams",
                                    Map.of(
                                            "participantToken", "t",
                                            "maxTokens", "kept",
                                            "maxTokenCount", 5,
                                            "tokenizer", "kept")));

            Map<?, ?> form = (Map<?, ?>) result.get("formParams");
            assertEquals(SecretMasker.REDACTED, form.get("participantToken"));
            assertEquals("kept", form.get("maxTokens"));
            assertEquals(5, form.get("maxTokenCount"));
            assertEquals("kept", form.get("tokenizer"));
        }

        @Test
        @DisplayName("should mask keys case-insensitively and with special characters")
        void shouldMaskKeysCaseInsensitive() {
            Map<String, Object> input =
                    Map.of(
                            "Api-Key", "12345",
                            "TOKEN", "abcde",
                            "normal", "keepme");

            Map<String, Object> result = SecretMasker.mask(input);

            assertEquals(SecretMasker.REDACTED, result.get("Api-Key"));
            assertEquals(SecretMasker.REDACTED, result.get("TOKEN"));
            assertEquals("keepme", result.get("normal"));
        }

        @Test
        @DisplayName("restoreRedacted swaps sentinels for stored values, leaves the rest")
        void restoreRedactedRoundTripsAnEdit() {
            Map<String, Object> stored =
                    Map.of("secretAccessKey", "shh", "accessKeyId", "AKIAEXAMPLE");
            Map<String, Object> incoming =
                    Map.of(
                            "secretAccessKey", SecretMasker.REDACTED,
                            "accessKeyId", "AKIA-NEW",
                            "bucket", "inbox");

            Map<String, Object> merged = SecretMasker.restoreRedacted(incoming, stored);

            assertEquals("shh", merged.get("secretAccessKey"));
            assertEquals("AKIA-NEW", merged.get("accessKeyId"));
            assertEquals("inbox", merged.get("bucket"));
        }

        @Test
        @DisplayName("restoreRedacted leaves a sentinel with no stored counterpart in place")
        void restoreRedactedWithoutStoredValueStaysSentinel() {
            Map<String, Object> merged =
                    SecretMasker.restoreRedacted(
                            Map.of("secretAccessKey", SecretMasker.REDACTED), Map.of());

            assertEquals(SecretMasker.REDACTED, merged.get("secretAccessKey"));
        }

        @Test
        @DisplayName("should mask camelCase secretAccessKey despite no word boundary")
        void shouldMaskCamelCaseSecretAccessKey() {
            Map<String, Object> input =
                    Map.of(
                            "secretAccessKey", "shh",
                            "accessKeyId", "AKIAEXAMPLE");

            Map<String, Object> result = SecretMasker.mask(input);

            assertEquals(SecretMasker.REDACTED, result.get("secretAccessKey"));
            // Access key ids are username-like, not secrets.
            assertEquals("AKIAEXAMPLE", result.get("accessKeyId"));
        }

        @Test
        @DisplayName("should mask camelCase signingSecret despite no word boundary")
        void shouldMaskCamelCaseSigningSecret() {
            Map<String, Object> input = Map.of("signingSecret", "shh", "webhookId", "whk_abc");

            Map<String, Object> result = SecretMasker.mask(input);

            assertEquals(SecretMasker.REDACTED, result.get("signingSecret"));
            assertEquals("whk_abc", result.get("webhookId"));
        }

        @Test
        @DisplayName("should mask nested map sensitive keys")
        void shouldMaskNestedMapSensitiveKeys() {
            Map<String, Object> input =
                    Map.of(
                            "outer",
                            Map.of(
                                    "jwt",
                                    "tokenValue",
                                    "inner",
                                    Map.of(
                                            "secret", "deepValue",
                                            "other", "ok")));

            Map<String, Object> result = SecretMasker.mask(input);

            Map<String, Object> outer = (Map<String, Object>) result.get("outer");
            assertEquals(SecretMasker.REDACTED, outer.get("jwt"));
            Map<String, Object> inner = (Map<String, Object>) outer.get("inner");
            assertEquals(SecretMasker.REDACTED, inner.get("secret"));
            assertEquals("ok", inner.get("other"));
        }

        @Test
        @DisplayName("should mask sensitive keys inside lists")
        void shouldMaskSensitiveKeysInsideLists() {
            Map<String, Object> input =
                    Map.of(
                            "list",
                            List.of(
                                    Map.of("token", "abc123"),
                                    Map.of("username", "john"),
                                    "stringValue"));

            Map<String, Object> result = SecretMasker.mask(input);

            List<?> list = (List<?>) result.get("list");
            Map<String, Object> first = (Map<String, Object>) list.get(0);
            assertEquals(SecretMasker.REDACTED, first.get("token"));
            Map<String, Object> second = (Map<String, Object>) list.get(1);
            assertEquals("john", second.get("username"));
            assertEquals("stringValue", list.get(2));
        }

        @Test
        @DisplayName("should ignore null values")
        void shouldIgnoreNullValues() {
            // IMPORTANT: Map.of(...) does not allow nulls -> use a mutable Map instead
            Map<String, Object> input = new HashMap<>();
            input.put("password", null);
            input.put("normal", null);

            Map<String, Object> result = SecretMasker.mask(input);

            // Null values are completely filtered out
            assertFalse(result.containsKey("password"));
            assertFalse(result.containsKey("normal"));
            assertTrue(result.isEmpty(), "Result map should be empty if all entries were null");
        }

        @Test
        @DisplayName("should not mask when key does not match pattern")
        void shouldNotMaskWhenKeyNotSensitive() {
            Map<String, Object> input = Map.of("email", "test@example.com");

            Map<String, Object> result = SecretMasker.mask(input);
            assertEquals("test@example.com", result.get("email"));
        }
    }

    @Nested
    @DisplayName("Deep masking edge branches")
    class DeepMaskBranches {

        @Test
        @DisplayName("should filter out null values inside nested map")
        void shouldFilterOutNullValuesInsideNestedMap() {
            // outer -> { inner -> { "token": null, "username": "john" } }
            Map<String, Object> inner = new HashMap<>();
            inner.put("token", null); // <- should be filtered out in the result (branch false)
            inner.put("username", "john"); // <- should remain

            Map<String, Object> input = Map.of("outer", Map.of("inner", inner));

            Map<String, Object> result = SecretMasker.mask(input);

            Map<String, Object> outer = (Map<String, Object>) result.get("outer");
            Map<String, Object> maskedInner = (Map<String, Object>) outer.get("inner");

            // "token" was null -> should be completely absent (filter branch in deepMask(Map))
            assertFalse(maskedInner.containsKey("token"));
            // "username" remains unchanged
            assertEquals("john", maskedInner.get("username"));
        }

        @Test
        @DisplayName("should not mask when key is null (falls back to deepMask(value))")
        void shouldNotMaskWhenKeyIsNull() {
            // Map with null key: { null: "plainText", "password": "toHide" }
            Map<String, Object> sensitive = new HashMap<>();
            sensitive.put(null, "plainText"); // <- key == null -> no masking, value stays
            sensitive.put("password", "toHide"); // <- sensitive key -> will be masked

            Map<String, Object> input = Map.of("outer", sensitive);

            Map<String, Object> result = SecretMasker.mask(input);

            Map<String, Object> outer = (Map<String, Object>) result.get("outer");
            assertTrue(outer.containsKey(null), "Null key should be preserved");
            assertEquals("plainText", outer.get(null), "Value for null key must not be masked");
            assertEquals(
                    SecretMasker.REDACTED, outer.get("password"), "Sensitive keys must be masked");
        }
    }

    record SigningForm(String participantToken, String password, MultipartFile certFile) {}

    record CreatedKey(String label, String secret) {}

    record KeystoreUpload(byte[] p12Keystore) {}

    @Test
    void passesEmptyBodiesAndNullListItemsThrough() {
        assertNull(SecretMasker.maskValue("result", ResponseEntity.noContent().build()));
        assertEquals(
                java.util.Arrays.asList("a", null),
                SecretMasker.maskValue("items", java.util.Arrays.asList("a", null)));
    }

    @Test
    void keepsOnlyTheLengthOfBinaryFields() {
        Object masked = SecretMasker.maskValue("request", new KeystoreUpload(new byte[] {1, 2, 3}));

        assertEquals(Map.of("p12Keystore", "[binary data length=3]"), masked);
    }

    @Test
    void masksSecretsNamedInLowerRiskForms() {
        Map<String, Object> result =
                SecretMasker.mask(
                        Map.of(
                                "mfaSecret", "s",
                                "pin", "1234",
                                "mfaCode", "123456",
                                "code", "oauth-code",
                                "requireToken", "true",
                                "statusCode", 401,
                                "errorCode", "E1"));

        assertEquals(SecretMasker.REDACTED, result.get("mfaSecret"));
        assertEquals(SecretMasker.REDACTED, result.get("pin"));
        assertEquals(SecretMasker.REDACTED, result.get("mfaCode"));
        assertEquals(SecretMasker.REDACTED, result.get("code"));
        assertEquals("true", result.get("requireToken"));
        assertEquals(401, result.get("statusCode"));
        assertEquals("E1", result.get("errorCode"));
    }

    @Test
    void masksFieldsOfRequestObjectsWithoutReadingUploads() {
        var file =
                new MockMultipartFile("certFile", "id.p12", "application/x-pkcs12", new byte[42]);

        Object masked =
                SecretMasker.maskValue(
                        "request", new SigningForm("participant-secret", "hunter2", file));

        Map<?, ?> fields = assertInstanceOf(Map.class, masked);
        assertEquals(SecretMasker.REDACTED, fields.get("participantToken"));
        assertEquals(SecretMasker.REDACTED, fields.get("password"));
        Map<?, ?> upload = assertInstanceOf(Map.class, fields.get("certFile"));
        assertEquals("id.p12", upload.get("originalFilename"));
        assertEquals(42L, ((Number) upload.get("size")).longValue());
        assertEquals(2, upload.size());
        assertFalse(masked.toString().contains("participant-secret"));
    }

    @Test
    void masksSecretsInResponseBodies() {
        Object masked =
                SecretMasker.maskValue(
                        "result", ResponseEntity.ok(new CreatedKey("ci-bot", "sk-live-123")));

        assertEquals(Map.of("label", "ci-bot", "secret", SecretMasker.REDACTED), masked);
    }

    static class TempFileDownload extends ByteArrayResource implements WritableResource {
        boolean opened;

        TempFileDownload() {
            super(new byte[] {1, 2, 3});
        }

        @Override
        public OutputStream getOutputStream() {
            opened = true;
            return OutputStream.nullOutputStream();
        }
    }

    static class SigningHelper {
        public String getSecret() {
            return "not-a-dto";
        }
    }

    @Test
    void leavesFileDownloadsUntouched() {
        var download = new TempFileDownload();

        Object masked = SecretMasker.maskValue("result", ResponseEntity.ok(download));

        assertSame(download, masked);
        assertFalse(download.opened);
    }

    @Test
    void convertsOnlyRequestResponseAndRecordTypes() {
        var helper = new SigningHelper();

        assertSame(helper, SecretMasker.maskValue("helper", helper));
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "secretKey",
                "privateKey",
                "accessKey",
                "signingKey",
                "licenseKey",
                "customGlobalAPIKey",
                "premium.key",
                "passphrase",
                "otpCode",
                "verificationCode",
                "backupCodes",
                "credentials",
                "authorizationHeader"
            })
    void masksKeysAndCodesNamedAsSecrets(String field) {
        assertTrue(SecretMasker.isSensitiveKey(field));
    }

    @ParameterizedTest
    @ValueSource(strings = {"key", "keyLength", "country_code", "pin_number", "statusCode"})
    void keepsNamesThatOnlyContainKeyCodeOrPin(String field) {
        assertFalse(SecretMasker.isSensitiveKey(field));
    }
}
