package stirling.software.proprietary.security.controller.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

import java.io.IOException;
import java.lang.reflect.Field;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.MockedStatic;
import org.mockito.junit.jupiter.MockitoExtension;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.context.ApplicationContext;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.util.GeneralUtils;
import stirling.software.proprietary.mcp.security.McpIdpPreflightService;
import stirling.software.proprietary.security.model.api.admin.SettingValueResponse;
import stirling.software.proprietary.security.model.api.admin.UpdateSettingValueRequest;
import stirling.software.proprietary.security.model.api.admin.UpdateSettingsRequest;
import stirling.software.proprietary.security.service.IssuerDiscoveryProbe;
import stirling.software.proprietary.service.AiEngineConfigSync;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

@ExtendWith(MockitoExtension.class)
@DisplayName("AdminSettingsController")
class AdminSettingsControllerTest {

    private ApplicationProperties applicationProperties;
    private ObjectMapper objectMapper;
    private ApplicationContext applicationContext;
    private AiEngineConfigSync aiEngineConfigSync;
    private IssuerDiscoveryProbe issuerDiscoveryProbe;

    private AdminSettingsController controller;

    @BeforeEach
    void setUp() {
        applicationProperties = new ApplicationProperties();
        objectMapper = JsonMapper.builder().build();
        applicationContext = org.mockito.Mockito.mock(ApplicationContext.class);
        aiEngineConfigSync = org.mockito.Mockito.mock(AiEngineConfigSync.class);
        issuerDiscoveryProbe = org.mockito.Mockito.mock(IssuerDiscoveryProbe.class);
        controller =
                new AdminSettingsController(
                        applicationProperties,
                        objectMapper,
                        applicationContext,
                        aiEngineConfigSync,
                        new McpIdpPreflightService(
                                applicationProperties,
                                org.mockito.Mockito.mock(ObjectProvider.class)),
                        issuerDiscoveryProbe);
        clearPendingChanges();
    }

    @AfterEach
    void tearDown() {
        clearPendingChanges();
    }

    // pendingChanges is a static map shared across instances; reset between tests.
    @SuppressWarnings("unchecked")
    private void clearPendingChanges() {
        try {
            Field field = AdminSettingsController.class.getDeclaredField("pendingChanges");
            field.setAccessible(true);
            ((ConcurrentHashMap<String, Object>) field.get(null)).clear();
        } catch (ReflectiveOperationException e) {
            throw new RuntimeException(e);
        }
    }

    @SuppressWarnings("unchecked")
    private void putPending(String key, Object value) {
        try {
            Field field = AdminSettingsController.class.getDeclaredField("pendingChanges");
            field.setAccessible(true);
            ((ConcurrentHashMap<String, Object>) field.get(null)).put(key, value);
        } catch (ReflectiveOperationException e) {
            throw new RuntimeException(e);
        }
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> pending() {
        try {
            Field field = AdminSettingsController.class.getDeclaredField("pendingChanges");
            field.setAccessible(true);
            return Map.copyOf((ConcurrentHashMap<String, Object>) field.get(null));
        } catch (ReflectiveOperationException e) {
            throw new RuntimeException(e);
        }
    }

    @Nested
    @DisplayName("getSettings")
    class GetSettings {

        @Test
        @DisplayName("returns full settings map without pending changes")
        void returnsSettings() {
            ResponseEntity<?> response = controller.getSettings(false);

            assertThat(response.getStatusCode().is2xxSuccessful()).isTrue();
            assertThat(response.getBody()).isInstanceOf(Map.class);
            @SuppressWarnings("unchecked")
            Map<String, Object> body = (Map<String, Object>) response.getBody();
            assertThat(body).containsKey("security");
            assertThat(body).containsKey("system");
        }

        @Test
        @DisplayName("merges pending changes when includePending is true")
        void mergesPendingChanges() {
            putPending("ui.appNameNavbar", "Custom Name");

            ResponseEntity<?> response = controller.getSettings(true);

            assertThat(response.getStatusCode().is2xxSuccessful()).isTrue();
            Map<?, ?> body = (Map<?, ?>) response.getBody();
            Map<?, ?> ui = (Map<?, ?>) body.get("ui");
            assertThat(ui.get("appNameNavbar")).isEqualTo("Custom Name");
        }

        @Test
        @DisplayName("masks sensitive password fields")
        void masksSensitiveFields() {
            applicationProperties.getMail().setPassword("supersecret");

            ResponseEntity<?> response = controller.getSettings(false);

            Map<?, ?> body = (Map<?, ?>) response.getBody();
            Map<?, ?> mail = (Map<?, ?>) body.get("mail");
            assertThat(mail.get("password")).isEqualTo("********");
        }
    }

    @Nested
    @DisplayName("getSettingsDelta")
    class GetSettingsDelta {

        @Test
        @DisplayName("reports no pending changes when empty")
        void emptyDelta() {
            ResponseEntity<?> response = controller.getSettingsDelta();

            Map<?, ?> body = (Map<?, ?>) response.getBody();
            assertThat(body.get("hasPendingChanges")).isEqualTo(false);
            assertThat(body.get("count")).isEqualTo(0);
        }

        @Test
        @DisplayName("reports pending changes with count")
        void withPending() {
            putPending("ui.appName", "Foo");
            putPending("system.enableAnalytics", false);

            ResponseEntity<?> response = controller.getSettingsDelta();

            Map<?, ?> body = (Map<?, ?>) response.getBody();
            assertThat(body.get("hasPendingChanges")).isEqualTo(true);
            assertThat(body.get("count")).isEqualTo(2);
        }

        @Test
        @DisplayName("masks a pending inline ID token decryption key")
        void masksPendingIdTokenDecryptionKey() {
            putPending("security.oauth2.idTokenDecryptionKey", "-----BEGIN PRIVATE KEY-----");

            Map<?, ?> body = (Map<?, ?>) controller.getSettingsDelta().getBody();

            Map<?, ?> pending = (Map<?, ?>) body.get("pendingChanges");
            assertThat(pending.get("security.oauth2.idTokenDecryptionKey")).isEqualTo("********");
        }

        @Test
        @DisplayName("masks secrets nested in a pending parent value")
        void masksNestedPendingSecrets() {
            putPending(
                    "security.oauth2",
                    Map.of("clientSecret", "real-secret", "idTokenDecryptionKey", "pem"));

            Map<?, ?> body = (Map<?, ?>) controller.getSettingsDelta().getBody();

            Map<?, ?> oauth2 =
                    (Map<?, ?>) ((Map<?, ?>) body.get("pendingChanges")).get("security.oauth2");
            assertThat(oauth2.get("clientSecret")).isEqualTo("********");
            assertThat(oauth2.get("idTokenDecryptionKey")).isEqualTo("********");
        }
    }

    @Nested
    @DisplayName("updateSettings")
    class UpdateSettings {

        @Test
        @DisplayName("rejects null settings map with 400")
        void rejectsNull() {
            UpdateSettingsRequest request = new UpdateSettingsRequest();
            request.setSettings(null);

            ResponseEntity<Map<String, Object>> response = controller.updateSettings(request);

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
            assertThat(response.getBody()).containsKey("error");
        }

        @Test
        @DisplayName("rejects empty settings map with 400")
        void rejectsEmpty() {
            UpdateSettingsRequest request = new UpdateSettingsRequest();
            request.setSettings(Map.of());

            ResponseEntity<Map<String, Object>> response = controller.updateSettings(request);

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        }

        @Test
        @DisplayName("rejects invalid setting key format with 400")
        void rejectsInvalidKey() {
            UpdateSettingsRequest request = new UpdateSettingsRequest();
            request.setSettings(Map.of("bad key with spaces", "x"));

            ResponseEntity<Map<String, Object>> response = controller.updateSettings(request);

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
            assertThat(response.getBody().get("error").toString()).contains("Invalid setting key");
        }

        @Test
        @DisplayName("rejects an out-of-range aiEngine numeric with 400")
        void rejectsOutOfRangeAiEngineNumeric() {
            // An out-of-range value would make the engine reject every later push, including the
            // one that fixes it.
            UpdateSettingsRequest request = new UpdateSettingsRequest();
            request.setSettings(Map.of("aiEngine.limits.modelMaxConcurrency", 0));

            ResponseEntity<Map<String, Object>> response = controller.updateSettings(request);

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
            assertThat(response.getBody().get("error").toString()).contains("at least 1");
        }

        @Test
        @DisplayName("accepts zero maxSearches, which legitimately means no retrieval")
        void acceptsZeroMaxSearches() {
            UpdateSettingsRequest request = new UpdateSettingsRequest();
            request.setSettings(Map.of("aiEngine.rag.maxSearches", 0));

            try (MockedStatic<GeneralUtils> mocked = mockStatic(GeneralUtils.class)) {
                ResponseEntity<Map<String, Object>> response = controller.updateSettings(request);

                assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
            }
        }

        @Test
        @DisplayName("rejects unknown section prefix with 400")
        void rejectsUnknownSection() {
            UpdateSettingsRequest request = new UpdateSettingsRequest();
            request.setSettings(Map.of("nope.value", "x"));

            ResponseEntity<Map<String, Object>> response = controller.updateSettings(request);

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        }

        @Test
        @DisplayName("rejects duplicate watched-folder paths with 400")
        void rejectsDuplicatePaths() {
            UpdateSettingsRequest request = new UpdateSettingsRequest();
            request.setSettings(
                    Map.of(
                            "system.customPaths.pipeline.watchedFoldersDirs",
                            List.of("/tmp/a", "/tmp/a")));

            ResponseEntity<Map<String, Object>> response = controller.updateSettings(request);

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
            assertThat(response.getBody().get("error").toString()).contains("Duplicate");
        }

        @Test
        @DisplayName("rejects overlapping watched-folder paths with 400")
        void rejectsOverlappingPaths() {
            UpdateSettingsRequest request = new UpdateSettingsRequest();
            request.setSettings(
                    Map.of(
                            "system.customPaths.pipeline.watchedFoldersDirs",
                            List.of("/tmp/parent", "/tmp/parent/child")));

            ResponseEntity<Map<String, Object>> response = controller.updateSettings(request);

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
            assertThat(response.getBody().get("error").toString()).contains("Overlapping");
        }

        @Test
        @DisplayName("applies valid settings and tracks them as pending")
        void appliesValidSettings() {
            UpdateSettingsRequest request = new UpdateSettingsRequest();
            request.setSettings(Map.of("ui.appName", "My App"));

            try (MockedStatic<GeneralUtils> mocked = mockStatic(GeneralUtils.class)) {
                ResponseEntity<Map<String, Object>> response = controller.updateSettings(request);

                assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
                assertThat(response.getBody().get("message").toString()).contains("Successfully");
                mocked.verify(
                        () -> GeneralUtils.updateSettingsTransactional(request.getSettings()));
            }
        }

        @Test
        @DisplayName("keeps the licence key out of the log")
        void licenceKeyNotLogged() {
            UpdateSettingValueRequest request = new UpdateSettingValueRequest();
            request.setValue("licence-abc");
            Logger logger = (Logger) LoggerFactory.getLogger(AdminSettingsController.class);
            ListAppender<ILoggingEvent> appender = new ListAppender<>();
            appender.start();
            logger.addAppender(appender);

            try (MockedStatic<GeneralUtils> mocked = mockStatic(GeneralUtils.class)) {
                controller.updateSettingValue("premium.key", request);
            } finally {
                logger.detachAppender(appender);
            }

            assertThat(appender.list)
                    .extracting(ILoggingEvent::getFormattedMessage)
                    .noneMatch(message -> message.contains("licence-abc"))
                    .anyMatch(message -> message.contains("premium.key = <redacted>"));
        }

        @Test
        @DisplayName("returns 500 when persistence throws IOException")
        void persistenceIOException() {
            UpdateSettingsRequest request = new UpdateSettingsRequest();
            request.setSettings(Map.of("ui.appName", "My App"));

            try (MockedStatic<GeneralUtils> mocked = mockStatic(GeneralUtils.class)) {
                mocked.when(() -> GeneralUtils.updateSettingsTransactional(request.getSettings()))
                        .thenThrow(new IOException("disk full"));

                ResponseEntity<Map<String, Object>> response = controller.updateSettings(request);

                assertThat(response.getStatusCode()).isEqualTo(HttpStatus.INTERNAL_SERVER_ERROR);
            }
        }

        @Test
        @DisplayName("returns 400 when persistence throws IllegalArgumentException")
        void persistenceIllegalArgument() {
            UpdateSettingsRequest request = new UpdateSettingsRequest();
            request.setSettings(Map.of("ui.appName", "My App"));

            try (MockedStatic<GeneralUtils> mocked = mockStatic(GeneralUtils.class)) {
                mocked.when(() -> GeneralUtils.updateSettingsTransactional(request.getSettings()))
                        .thenThrow(new IllegalArgumentException("bad"));

                ResponseEntity<Map<String, Object>> response = controller.updateSettings(request);

                assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
            }
        }

        @Test
        @DisplayName("drops a masked ******** secret so a UI round-trip can't overwrite a real key")
        void dropsMaskedSecretValue() {
            UpdateSettingsRequest request = new UpdateSettingsRequest();
            Map<String, Object> settings = new HashMap<>();
            settings.put("aiEngine.models.apiKey", "********");
            settings.put("ui.appName", "My App");
            request.setSettings(settings);

            try (MockedStatic<GeneralUtils> mocked = mockStatic(GeneralUtils.class)) {
                ResponseEntity<Map<String, Object>> response = controller.updateSettings(request);

                assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
                // The masked secret is stripped; only the real change is persisted.
                mocked.verify(
                        () ->
                                GeneralUtils.updateSettingsTransactional(
                                        argThat(
                                                (Map<String, Object> m) ->
                                                        !m.containsKey("aiEngine.models.apiKey")
                                                                && m.containsKey("ui.appName"))));
            }
        }

        @Test
        @DisplayName("forwards only aiEngine.* pending keys to the engine live-push")
        void forwardsOnlyAiEngineKeysToLivePush() {
            UpdateSettingsRequest request = new UpdateSettingsRequest();
            Map<String, Object> settings = new HashMap<>();
            settings.put("aiEngine.models.provider", "ollama");
            settings.put("ui.appName", "My App");
            request.setSettings(settings);

            try (MockedStatic<GeneralUtils> mocked = mockStatic(GeneralUtils.class)) {
                controller.updateSettings(request);

                verify(aiEngineConfigSync)
                        .pushLiveAfterSave(
                                argThat(
                                        (Map<String, Object> m) ->
                                                m.containsKey("aiEngine.models.provider")
                                                        && !m.containsKey("ui.appName")));
            }
        }

        @Test
        @DisplayName("applies User Preferences defaults live instead of waiting for a restart")
        void appliesUserPreferenceDefaultsLive() {
            putPending("ui.defaultHideUnavailableTools", false);
            UpdateSettingsRequest request = new UpdateSettingsRequest();
            Map<String, Object> settings = new HashMap<>();
            settings.put("ui.defaultHideUnavailableTools", true);
            settings.put("ui.defaultHideUnavailableConversions", "true");
            settings.put("ui.defaultStartupView", "read");
            settings.put("ui.appName", "My App");
            request.setSettings(settings);

            try (MockedStatic<GeneralUtils> mocked = mockStatic(GeneralUtils.class)) {
                controller.updateSettings(request);
            }

            ApplicationProperties.Ui ui = applicationProperties.getUi();
            assertThat(ui.isDefaultHideUnavailableTools()).isTrue();
            assertThat(ui.isDefaultHideUnavailableConversions()).isTrue();
            assertThat(ui.getDefaultStartupView()).isEqualTo("read");
            // Applied keys leave the pending list, including one an earlier save left there.
            assertThat(pending()).containsOnlyKeys("ui.appName");
        }

        @Test
        @DisplayName("keeps an unreadable User Preferences value pending")
        void keepsUnreadableValuePending() {
            UpdateSettingsRequest request = new UpdateSettingsRequest();
            request.setSettings(new HashMap<>(Map.of("ui.defaultHideUnavailableTools", "yes")));

            try (MockedStatic<GeneralUtils> mocked = mockStatic(GeneralUtils.class)) {
                controller.updateSettings(request);
            }

            assertThat(applicationProperties.getUi().isDefaultHideUnavailableTools()).isFalse();
            assertThat(pending()).containsKey("ui.defaultHideUnavailableTools");
        }
    }

    @Nested
    @DisplayName("getSettingsSection")
    class GetSettingsSection {

        @Test
        void ownerPasswordPolicyRemainsBooleanIncludingPendingFalse() {
            putPending("security.honorOwnerPasswords", false);
            @SuppressWarnings("unchecked")
            Map<String, Object> body =
                    (Map<String, Object>) controller.getSettingsSection("security", true).getBody();
            assertThat(body.get("honorOwnerPasswords")).isEqualTo(true);
            assertThat(((Map<?, ?>) body.get("_pending")).get("honorOwnerPasswords"))
                    .isEqualTo(false);
            applicationProperties.getSecurity().setHonorOwnerPasswords(false);
            @SuppressWarnings("unchecked")
            Map<String, Object> active =
                    (Map<String, Object>)
                            controller.getSettingsSection("security", false).getBody();
            assertThat(active.get("honorOwnerPasswords")).isEqualTo(false);
        }

        @Test
        @DisplayName("returns 400 for invalid section name")
        void invalidSection() {
            ResponseEntity<?> response = controller.getSettingsSection("nonsense", true);

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
            assertThat(response.getBody().toString()).contains("Invalid section name");
        }

        @Test
        @DisplayName("returns section data for valid section")
        void validSection() {
            ResponseEntity<?> response = controller.getSettingsSection("security", false);

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
            assertThat(response.getBody()).isInstanceOf(Map.class);
        }

        @Test
        @DisplayName("adds _pending block when section has pending changes")
        void includesPending() {
            putPending("ui.appName", "Pending App");

            ResponseEntity<?> response = controller.getSettingsSection("ui", true);

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
            @SuppressWarnings("unchecked")
            Map<String, Object> body = (Map<String, Object>) response.getBody();
            assertThat(body).containsKey("_pending");
        }
    }

    @Nested
    @DisplayName("updateSettingsSection")
    class UpdateSettingsSection {

        @Test
        @DisplayName("rejects null section data with 400")
        void rejectsNull() {
            ResponseEntity<Map<String, Object>> response =
                    controller.updateSettingsSection("security", null);

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        }

        @Test
        @DisplayName("rejects invalid section name with 400")
        void rejectsInvalidSection() {
            ResponseEntity<Map<String, Object>> response =
                    controller.updateSettingsSection("bogus", Map.of("foo", "bar"));

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
            assertThat(response.getBody().get("error").toString()).contains("Invalid section name");
        }

        @Test
        @DisplayName("updates valid section settings and tracks pending")
        void updatesValidSection() {
            try (MockedStatic<GeneralUtils> mocked = mockStatic(GeneralUtils.class)) {
                ResponseEntity<Map<String, Object>> response =
                        controller.updateSettingsSection(
                                "ui", new java.util.HashMap<>(Map.of("appName", "New")));

                assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
                assertThat(response.getBody().get("message").toString()).contains("Successfully");
                mocked.verify(
                        () ->
                                GeneralUtils.updateSettingsTransactional(
                                        Map.of("ui.appName", "New")));
            }
        }

        @Test
        @DisplayName("flattens nested blocks to leaf keys so partial saves keep siblings")
        void flattensNestedBlocks() {
            java.util.Map<String, Object> section = new java.util.HashMap<>();
            section.put("sharing", new java.util.HashMap<>(Map.of("emailEnabled", true)));

            try (MockedStatic<GeneralUtils> mocked = mockStatic(GeneralUtils.class)) {
                ResponseEntity<Map<String, Object>> response =
                        controller.updateSettingsSection("storage", section);

                assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
                mocked.verify(
                        () ->
                                GeneralUtils.updateSettingsTransactional(
                                        Map.of("storage.sharing.emailEnabled", true)));
                // The whole "storage.sharing" block is never written, so its siblings survive.
                mocked.verify(
                        () ->
                                GeneralUtils.updateSettingsTransactional(
                                        argThat(
                                                (Map<String, Object> m) ->
                                                        m.containsKey("storage.sharing"))),
                        never());
            }
        }

        @Test
        @DisplayName("rejects section payloads deeper than the setting key limit")
        void rejectsExcessivelyNestedBlocks() {
            java.util.Map<String, Object> section = new java.util.HashMap<>();
            java.util.Map<String, Object> current = section;
            for (int i = 0; i < 10; i++) {
                java.util.Map<String, Object> nested = new java.util.HashMap<>();
                current.put("level" + i, nested);
                current = nested;
            }
            current.put("value", true);

            try (MockedStatic<GeneralUtils> mocked = mockStatic(GeneralUtils.class)) {
                ResponseEntity<Map<String, Object>> response =
                        controller.updateSettingsSection("storage", section);

                assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
                mocked.verify(() -> GeneralUtils.updateSettingsTransactional(any()), never());
            }
        }

        @Test
        @DisplayName("keeps the real secret when a masked section is submitted back")
        void dropsMaskedSecretFromSection() {
            Map<String, Object> oauth2 = new HashMap<>();
            oauth2.put("idTokenDecryptionKey", "********");
            oauth2.put("clientId", "stirling");
            Map<String, Object> section = new HashMap<>();
            section.put("oauth2", oauth2);

            try (MockedStatic<GeneralUtils> mocked = mockStatic(GeneralUtils.class)) {
                ResponseEntity<Map<String, Object>> response =
                        controller.updateSettingsSection("security", section);

                assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
                mocked.verify(
                        () ->
                                GeneralUtils.updateSettingsTransactional(
                                        argThat(
                                                (Map<String, Object> m) ->
                                                        !m.containsKey(
                                                                        "security.oauth2.idTokenDecryptionKey")
                                                                && m.containsKey(
                                                                        "security.oauth2.clientId"))));
            }
        }

        @Test
        @DisplayName("auto-enables premium when license key provided")
        void autoEnablesPremium() {
            java.util.Map<String, Object> section = new java.util.HashMap<>();
            section.put("key", "license-123");

            try (MockedStatic<GeneralUtils> mocked = mockStatic(GeneralUtils.class)) {
                ResponseEntity<Map<String, Object>> response =
                        controller.updateSettingsSection("premium", section);

                assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
                // enabled flag auto-added and persisted
                mocked.verify(
                        () ->
                                GeneralUtils.updateSettingsTransactional(
                                        argThat(
                                                (Map<String, Object> m) ->
                                                        Boolean.TRUE.equals(
                                                                m.get("premium.enabled")))));
            }
        }

        @Test
        @DisplayName("a null leaf value is persisted and does not blow up pendingChanges")
        void nullLeafValueStillReturns200() {
            String leafKey = "storage.sharing.emailEnabled";
            java.util.Map<String, Object> sharing = new java.util.HashMap<>();
            sharing.put("emailEnabled", null);
            java.util.Map<String, Object> section = new java.util.HashMap<>();
            section.put("sharing", sharing);

            try (MockedStatic<GeneralUtils> mocked = mockStatic(GeneralUtils.class)) {
                ResponseEntity<Map<String, Object>> response =
                        controller.updateSettingsSection("storage", section);

                assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
                mocked.verify(
                        () ->
                                GeneralUtils.updateSettingsTransactional(
                                        argThat(
                                                (Map<String, Object> m) ->
                                                        m.containsKey(leafKey)
                                                                && m.get(leafKey) == null)));
            }
        }

        @Test
        @DisplayName("keeps the licence key out of the log")
        void licenceKeyNotLogged() {
            UpdateSettingValueRequest request = new UpdateSettingValueRequest();
            request.setValue("licence-abc");
            Logger logger = (Logger) LoggerFactory.getLogger(AdminSettingsController.class);
            ListAppender<ILoggingEvent> appender = new ListAppender<>();
            appender.start();
            logger.addAppender(appender);

            try (MockedStatic<GeneralUtils> mocked = mockStatic(GeneralUtils.class)) {
                controller.updateSettingValue("premium.key", request);
            } finally {
                logger.detachAppender(appender);
            }

            assertThat(appender.list)
                    .extracting(ILoggingEvent::getFormattedMessage)
                    .noneMatch(message -> message.contains("licence-abc"))
                    .anyMatch(message -> message.contains("premium.key = <redacted>"));
        }

        @Test
        @DisplayName("returns 500 when persistence throws IOException")
        void persistenceIOException() {
            try (MockedStatic<GeneralUtils> mocked = mockStatic(GeneralUtils.class)) {
                mocked.when(() -> GeneralUtils.updateSettingsTransactional(any()))
                        .thenThrow(new IOException("io"));

                ResponseEntity<Map<String, Object>> response =
                        controller.updateSettingsSection(
                                "ui", new java.util.HashMap<>(Map.of("appName", "New")));

                assertThat(response.getStatusCode()).isEqualTo(HttpStatus.INTERNAL_SERVER_ERROR);
            }
        }

        @Test
        @DisplayName("applies the User Preferences card live")
        void appliesUserPreferencesSectionLive() {
            java.util.Map<String, Object> section = new java.util.HashMap<>();
            section.put("defaultHideUnavailableTools", true);
            section.put("defaultToolPanelMode", "fullscreen");

            try (MockedStatic<GeneralUtils> mocked = mockStatic(GeneralUtils.class)) {
                ResponseEntity<Map<String, Object>> response =
                        controller.updateSettingsSection("ui", section);

                assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
            }

            assertThat(applicationProperties.getUi().isDefaultHideUnavailableTools()).isTrue();
            assertThat(applicationProperties.getUi().getDefaultToolPanelMode())
                    .isEqualTo("fullscreen");
            assertThat(pending()).isEmpty();
        }
    }

    @Nested
    @DisplayName("getSettingValue")
    class GetSettingValue {

        @Test
        @DisplayName("returns 400 for invalid key format")
        void invalidKey() {
            ResponseEntity<?> response = controller.getSettingValue("bad key");

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
            assertThat(response.getBody().toString()).contains("Invalid setting key");
        }

        @Test
        @DisplayName("returns 400 when key not found")
        void keyNotFound() {
            ResponseEntity<?> response = controller.getSettingValue("ui.nonExistentProperty");

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
            assertThat(response.getBody().toString()).contains("not found");
        }

        @Test
        @DisplayName("returns value for an existing key")
        void existingKey() {
            applicationProperties.getUi().setAppNameNavbar("Custom Name");

            ResponseEntity<?> response = controller.getSettingValue("ui.appNameNavbar");

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
            SettingValueResponse body = (SettingValueResponse) response.getBody();
            assertThat(body.getKey()).isEqualTo("ui.appNameNavbar");
            assertThat(body.getValue()).isEqualTo("Custom Name");
        }

        @Test
        @DisplayName("masks sensitive value for an existing secret key")
        void masksSecret() {
            applicationProperties.getMail().setPassword("secretval");

            ResponseEntity<?> response = controller.getSettingValue("mail.password");

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
            SettingValueResponse body = (SettingValueResponse) response.getBody();
            assertThat(body.getValue()).isEqualTo("********");
        }

        @Test
        @DisplayName("masks an inline PEM OIDC ID token decryption key")
        void masksIdTokenDecryptionKey() {
            applicationProperties
                    .getSecurity()
                    .getOauth2()
                    .setIdTokenDecryptionKey("-----BEGIN PRIVATE KEY-----\nabc\n");

            ResponseEntity<?> response =
                    controller.getSettingValue("security.oauth2.idTokenDecryptionKey");

            SettingValueResponse body = (SettingValueResponse) response.getBody();
            assertThat(body.getValue()).isEqualTo("********");
        }

        @Test
        @DisplayName("masks secrets nested inside a requested parent setting")
        void masksSecretsInParentSetting() {
            applicationProperties.getSecurity().getOauth2().setClientSecret("real-secret");
            applicationProperties
                    .getSecurity()
                    .getOauth2()
                    .setIdTokenDecryptionKey("-----BEGIN PRIVATE KEY-----");

            ResponseEntity<?> response = controller.getSettingValue("security.oauth2");

            Map<?, ?> value = (Map<?, ?>) ((SettingValueResponse) response.getBody()).getValue();
            assertThat(value.get("clientSecret")).isEqualTo("********");
            assertThat(value.get("idTokenDecryptionKey")).isEqualTo("********");
        }

        @Test
        @DisplayName("masks aiEngine apiKey but NOT the maxTokens numeric fields")
        void masksApiKeyButNotMaxTokens() {
            applicationProperties.getAiEngine().getModels().setApiKey("sk-real-key");
            applicationProperties.getAiEngine().getModels().setSmartMaxTokens(8192);

            // "token" as a substring of maxTokens must not trigger masking (would break the UI
            // and flip the integer to a "********" string).
            ResponseEntity<?> tokensResp =
                    controller.getSettingValue("aiEngine.models.smartMaxTokens");
            SettingValueResponse tokens = (SettingValueResponse) tokensResp.getBody();
            assertThat(tokens.getValue()).isEqualTo(8192);

            // The real credential is still masked.
            ResponseEntity<?> keyResp = controller.getSettingValue("aiEngine.models.apiKey");
            SettingValueResponse key = (SettingValueResponse) keyResp.getBody();
            assertThat(key.getValue()).isEqualTo("********");
        }
    }

    @Nested
    @DisplayName("updateSettingValue")
    class UpdateSettingValue {

        @Test
        @DisplayName("returns 400 for invalid key format")
        void invalidKey() {
            UpdateSettingValueRequest request = new UpdateSettingValueRequest();
            request.setValue("x");

            ResponseEntity<String> response = controller.updateSettingValue("bad key", request);

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        }

        @Test
        @DisplayName("blocks saving masked value for sensitive field")
        void blocksMaskedSensitive() {
            UpdateSettingValueRequest request = new UpdateSettingValueRequest();
            request.setValue("********");

            ResponseEntity<String> response =
                    controller.updateSettingValue("mail.password", request);

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
            assertThat(response.getBody()).contains("Cannot save masked");
        }

        @Test
        @DisplayName("saves a valid value and tracks pending")
        void savesValue() {
            UpdateSettingValueRequest request = new UpdateSettingValueRequest();
            request.setValue("Renamed");

            try (MockedStatic<GeneralUtils> mocked = mockStatic(GeneralUtils.class)) {
                ResponseEntity<String> response =
                        controller.updateSettingValue("ui.appName", request);

                assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
                assertThat(response.getBody()).contains("Successfully updated");
                mocked.verify(() -> GeneralUtils.saveKeyToSettings("ui.appName", "Renamed"));
            }
        }

        @Test
        @DisplayName("keeps stored secrets when a masked parent value is saved back")
        void dropsMaskedSecretsInParentValue() {
            Map<String, Object> oauth2 = new HashMap<>();
            oauth2.put("clientId", "stirling");
            oauth2.put("clientSecret", "********");
            oauth2.put("idTokenDecryptionKey", "********");
            UpdateSettingValueRequest request = new UpdateSettingValueRequest();
            request.setValue(oauth2);

            try (MockedStatic<GeneralUtils> mocked = mockStatic(GeneralUtils.class)) {
                ResponseEntity<String> response =
                        controller.updateSettingValue("security.oauth2", request);

                assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
                mocked.verify(
                        () ->
                                GeneralUtils.saveKeyToSettings(
                                        "security.oauth2", Map.of("clientId", "stirling")));
            }
        }

        @Test
        @DisplayName("keeps the licence key out of the log")
        void licenceKeyNotLogged() {
            UpdateSettingValueRequest request = new UpdateSettingValueRequest();
            request.setValue("licence-abc");
            Logger logger = (Logger) LoggerFactory.getLogger(AdminSettingsController.class);
            ListAppender<ILoggingEvent> appender = new ListAppender<>();
            appender.start();
            logger.addAppender(appender);

            try (MockedStatic<GeneralUtils> mocked = mockStatic(GeneralUtils.class)) {
                controller.updateSettingValue("premium.key", request);
            } finally {
                logger.detachAppender(appender);
            }

            assertThat(appender.list)
                    .extracting(ILoggingEvent::getFormattedMessage)
                    .noneMatch(message -> message.contains("licence-abc"))
                    .anyMatch(message -> message.contains("premium.key = <redacted>"));
        }

        @Test
        @DisplayName("returns 500 when persistence throws IOException")
        void persistenceIOException() {
            UpdateSettingValueRequest request = new UpdateSettingValueRequest();
            request.setValue("Renamed");

            try (MockedStatic<GeneralUtils> mocked = mockStatic(GeneralUtils.class)) {
                mocked.when(() -> GeneralUtils.saveKeyToSettings("ui.appName", "Renamed"))
                        .thenThrow(new IOException("io"));

                ResponseEntity<String> response =
                        controller.updateSettingValue("ui.appName", request);

                assertThat(response.getStatusCode()).isEqualTo(HttpStatus.INTERNAL_SERVER_ERROR);
            }
        }
    }

    @Nested
    @DisplayName("restartApplication")
    class RestartApplication {

        @Test
        @DisplayName("returns 503 when not running from a JAR (dev mode)")
        void devModeUnavailable() {
            try (MockedStatic<stirling.software.common.util.JarPathUtil> jar =
                    mockStatic(stirling.software.common.util.JarPathUtil.class)) {
                jar.when(stirling.software.common.util.JarPathUtil::currentJar).thenReturn(null);

                ResponseEntity<Map<String, Object>> response = controller.restartApplication();

                assertThat(response.getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
                assertThat(response.getBody().get("error").toString()).contains("development mode");
            }
        }

        @Test
        @DisplayName("returns 503 when restart helper jar is missing")
        void helperMissing() {
            try (MockedStatic<stirling.software.common.util.JarPathUtil> jar =
                    mockStatic(stirling.software.common.util.JarPathUtil.class)) {
                jar.when(stirling.software.common.util.JarPathUtil::currentJar)
                        .thenReturn(java.nio.file.Path.of("app.jar"));
                jar.when(stirling.software.common.util.JarPathUtil::restartHelperJar)
                        .thenReturn(null);

                ResponseEntity<Map<String, Object>> response = controller.restartApplication();

                assertThat(response.getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
                assertThat(response.getBody().get("error").toString())
                        .contains("Restart helper not found");
            }
        }
    }

    @Nested
    @DisplayName("POST /setup-complete")
    class CompleteSetup {

        @Test
        @DisplayName("persists the flag and applies it without a restart")
        void marksComplete() {
            applicationProperties.getSystem().setSetupCompleted(false);
            try (MockedStatic<GeneralUtils> mocked = mockStatic(GeneralUtils.class)) {
                ResponseEntity<Map<String, Object>> response = controller.completeSetup();

                assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
                assertThat(response.getBody()).containsEntry("persisted", true);
                assertThat(applicationProperties.getSystem().isSetupCompleted()).isTrue();
                mocked.verify(() -> GeneralUtils.saveKeyToSettings("system.setupCompleted", true));
            }
        }

        @Test
        @DisplayName("applies the flag in memory even when the settings file cannot be written")
        void saveFails() {
            applicationProperties.getSystem().setSetupCompleted(false);
            try (MockedStatic<GeneralUtils> mocked = mockStatic(GeneralUtils.class)) {
                mocked.when(() -> GeneralUtils.saveKeyToSettings("system.setupCompleted", true))
                        .thenThrow(new IOException("read-only file system"));

                ResponseEntity<Map<String, Object>> response = controller.completeSetup();

                assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
                assertThat(response.getBody()).containsEntry("persisted", false);
                assertThat(applicationProperties.getSystem().isSetupCompleted()).isTrue();
            }
        }
    }

    @Nested
    @DisplayName("POST /check-issuer")
    class CheckIssuer {

        @Test
        @DisplayName("reports whether the issuer answers discovery")
        void reportsReachability() {
            org.mockito.Mockito.when(
                            issuerDiscoveryProbe.answersDiscovery("https://id.example.com"))
                    .thenReturn(true);

            ResponseEntity<Map<String, Object>> response =
                    controller.checkIssuer(Map.of("issuer", "https://id.example.com"));

            assertThat(response.getBody()).containsEntry("reachable", true);
        }
    }
}
