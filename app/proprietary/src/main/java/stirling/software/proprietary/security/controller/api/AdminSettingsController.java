package stirling.software.proprietary.security.controller.api;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;

import org.springframework.boot.SpringApplication;
import org.springframework.context.ApplicationContext;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.util.HtmlUtils;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;

import jakarta.validation.Valid;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.annotations.api.AdminApi;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.signing.PadesLevel;
import stirling.software.common.signing.SignatureLevelPolicy;
import stirling.software.common.util.AppArgsCapture;
import stirling.software.common.util.GeneralUtils;
import stirling.software.common.util.JarPathUtil;
import stirling.software.common.util.RegexPatternUtils;
import stirling.software.proprietary.mcp.security.McpIdpPreflightService;
import stirling.software.proprietary.security.model.api.admin.SettingValueResponse;
import stirling.software.proprietary.security.model.api.admin.UpdateSettingValueRequest;
import stirling.software.proprietary.security.model.api.admin.UpdateSettingsRequest;
import stirling.software.proprietary.security.service.IssuerDiscoveryProbe;
import stirling.software.proprietary.service.AiEngineConfigSync;

import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

@AdminApi
@RequiredArgsConstructor
@PreAuthorize("hasRole('ADMIN')")
@Slf4j
public class AdminSettingsController {

    private final ApplicationProperties applicationProperties;
    private final ObjectMapper objectMapper;
    private final ApplicationContext applicationContext;
    private final AiEngineConfigSync aiEngineConfigSync;
    private final McpIdpPreflightService mcpPreflightService;
    private final IssuerDiscoveryProbe issuerDiscoveryProbe;

    // Track settings that have been modified but not yet applied (require restart)
    private static final ConcurrentHashMap<String, Object> pendingChanges =
            new ConcurrentHashMap<>();

    // Define specific sensitive field names that contain secret values
    private static final Set<String> SENSITIVE_FIELD_NAMES =
            new HashSet<>(
                    Arrays.asList(
                            // Passwords
                            "password",
                            "dbpassword",
                            "mailpassword",
                            "smtppassword",
                            // OAuth/API secrets
                            "clientsecret",
                            "apisecret",
                            "secret",
                            // API tokens
                            "apikey",
                            "accesstoken",
                            "refreshtoken",
                            "token",
                            // Specific secret keys (not all keys, and excluding premium.key)
                            "key", // automaticallyGenerated.key
                            "enterprisekey",
                            "licensekey"));

    @GetMapping
    @Operation(
            summary = "Get all application settings",
            description =
                    "Retrieve all current application settings. Use includePending=true to include"
                            + " settings that will take effect after restart. Admin access required.")
    @ApiResponses(
            value = {
                @ApiResponse(responseCode = "200", description = "Settings retrieved successfully"),
                @ApiResponse(
                        responseCode = "403",
                        description = "Access denied - Admin role required")
            })
    public ResponseEntity<?> getSettings(
            @RequestParam(value = "includePending", defaultValue = "false")
                    boolean includePending) {
        log.debug("Admin requested all application settings (includePending={})", includePending);

        // Convert ApplicationProperties to Map
        Map<String, Object> settings =
                objectMapper.convertValue(
                        applicationProperties, new TypeReference<Map<String, Object>>() {});

        if (includePending && !pendingChanges.isEmpty()) {
            // Merge pending changes into the settings map
            settings = mergePendingChanges(settings, pendingChanges);
        }

        // Mask sensitive fields after merging
        Map<String, Object> maskedSettings = maskSensitiveFields(settings);

        return ResponseEntity.ok(maskedSettings);
    }

    @GetMapping("/delta")
    @Operation(
            summary = "Get pending settings changes",
            description =
                    "Retrieve settings that have been modified but not yet applied (require"
                            + " restart). Admin access required.")
    @ApiResponses(
            value = {
                @ApiResponse(
                        responseCode = "200",
                        description = "Pending changes retrieved successfully"),
                @ApiResponse(
                        responseCode = "403",
                        description = "Access denied - Admin role required")
            })
    public ResponseEntity<?> getSettingsDelta() {
        Map<String, Object> response = new HashMap<>();
        // Mask sensitive fields in pending changes
        response.put("pendingChanges", maskSensitiveFields(new HashMap<>(pendingChanges)));
        response.put("hasPendingChanges", !pendingChanges.isEmpty());
        response.put("count", pendingChanges.size());

        log.debug("Admin requested pending changes - found {} settings", pendingChanges.size());
        return ResponseEntity.ok(response);
    }

    @PutMapping
    @Operation(
            summary = "Update application settings (delta updates)",
            description =
                    "Update specific application settings using dot notation keys. Only sends"
                            + " changed values. Changes take effect on restart. Admin access required.")
    @ApiResponses(
            value = {
                @ApiResponse(responseCode = "200", description = "Settings updated successfully"),
                @ApiResponse(responseCode = "400", description = "Invalid setting key or value"),
                @ApiResponse(
                        responseCode = "403",
                        description = "Access denied - Admin role required"),
                @ApiResponse(
                        responseCode = "500",
                        description = "Failed to save settings to configuration file")
            })
    public ResponseEntity<Map<String, Object>> updateSettings(
            @Valid @RequestBody UpdateSettingsRequest request) {
        try {
            Map<String, Object> settings = request.getSettings();
            if (settings == null || settings.isEmpty()) {
                return ResponseEntity.badRequest()
                        .body(Map.of("error", "No settings provided to update"));
            }

            // Mutable copy so we can drop masked "********" values: a UI round-trip must not
            // overwrite a real secret (e.g. an API key) with the placeholder from the GET.
            settings = new LinkedHashMap<>(settings);
            settings.entrySet()
                    .removeIf(
                            e -> {
                                if (!"********".equals(e.getValue())) {
                                    return false;
                                }
                                String key = e.getKey();
                                String leaf =
                                        key.contains(".")
                                                ? key.substring(key.lastIndexOf('.') + 1)
                                                : key;
                                return isSensitiveFieldWithPath(leaf, key);
                            });
            if (settings.isEmpty()) {
                return ResponseEntity.ok(Map.of("message", "No changed settings to update."));
            }

            // Validate all settings first before applying any changes
            for (Map.Entry<String, Object> entry : settings.entrySet()) {
                String key = entry.getKey();
                Object value = entry.getValue();

                if (!isValidSettingKey(key)) {
                    return ResponseEntity.badRequest()
                            .body(
                                    Map.of(
                                            "error",
                                            "Invalid setting key format: "
                                                    + HtmlUtils.htmlEscape(key)));
                }

                // Validate pipeline path settings
                String validationError = validatePipelinePathSetting(key, value);
                if (validationError == null) {
                    validationError = validateAiEngineNumericSetting(key, value);
                }
                if (validationError != null) {
                    return ResponseEntity.badRequest()
                            .body(Map.of("error", HtmlUtils.htmlEscape(validationError)));
                }
            }

            // Apply all updates in a single transaction (load once, update all, save once)
            // This ensures nested settings like oauth2.client.* don't lose sibling values
            GeneralUtils.updateSettingsTransactional(settings);

            // Track all as pending changes
            for (Map.Entry<String, Object> entry : settings.entrySet()) {
                String key = entry.getKey();
                Object value = entry.getValue();
                log.info("Admin updating setting: {} = {}", key, logSafeValue(key, value));
                applyLiveOrMarkPending(key, value);
            }

            // Push changed AI settings live so model/RAG/limit changes skip the restart.
            maybePushAiEngineLive(settings);

            return ResponseEntity.ok(
                    Map.of(
                            "message",
                            String.format(
                                    "Successfully updated %d setting(s). Changes will take effect on"
                                            + " application restart.",
                                    settings.size())));

        } catch (IOException e) {
            log.error("Failed to save settings to file: {}", e.getMessage(), e);
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(Map.of("error", GENERIC_FILE_ERROR));

        } catch (IllegalArgumentException e) {
            log.error("Invalid setting key or value: {}", e.getMessage(), e);
            return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                    .body(Map.of("error", GENERIC_INVALID_SETTING));
        } catch (Exception e) {
            log.error("Unexpected error while updating settings: {}", e.getMessage(), e);
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(Map.of("error", GENERIC_SERVER_ERROR));
        }
    }

    @GetMapping("/section/{sectionName}")
    @Operation(
            summary = "Get specific settings section",
            description =
                    "Retrieve settings for a specific section (e.g., security, system, ui). "
                            + "By default includes pending changes with awaitingRestart flags. Admin access required.")
    @ApiResponses(
            value = {
                @ApiResponse(
                        responseCode = "200",
                        description = "Section settings retrieved successfully"),
                @ApiResponse(responseCode = "400", description = "Invalid section name"),
                @ApiResponse(
                        responseCode = "403",
                        description = "Access denied - Admin role required")
            })
    public ResponseEntity<?> getSettingsSection(
            @PathVariable String sectionName,
            @RequestParam(defaultValue = "true") boolean includePending) {
        try {
            Object sectionData = getSectionData(sectionName);
            if (sectionData == null) {
                return ResponseEntity.badRequest()
                        .body(
                                "Invalid section name: "
                                        + HtmlUtils.htmlEscape(sectionName)
                                        + ". Valid sections: "
                                        + String.join(", ", VALID_SECTION_NAMES));
            }

            // Convert to Map for manipulation
            @SuppressWarnings("unchecked")
            Map<String, Object> sectionMap = objectMapper.convertValue(sectionData, Map.class);

            if (includePending && !pendingChanges.isEmpty()) {
                // Add pending changes block for this section
                Map<String, Object> sectionPending = extractPendingForSection(sectionName);
                if (!sectionPending.isEmpty()) {
                    sectionMap.put("_pending", sectionPending);
                }
            }

            // Mask sensitive fields before returning to frontend
            sectionMap = maskSensitiveFields(sectionMap);

            log.debug(
                    "Admin requested settings section: {} (includePending={})",
                    sectionName,
                    includePending);
            return ResponseEntity.ok(sectionMap);
        } catch (IllegalArgumentException e) {
            log.error("Invalid section name {}: {}", sectionName, e.getMessage(), e);
            return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                    .body("Invalid section name: " + HtmlUtils.htmlEscape(sectionName));
        } catch (Exception e) {
            log.error("Error retrieving section {}: {}", sectionName, e.getMessage(), e);
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body("Failed to retrieve section.");
        }
    }

    @PutMapping("/section/{sectionName}")
    @Operation(
            summary = "Update specific settings section",
            description = "Update all settings within a specific section. Admin access required.")
    @ApiResponses(
            value = {
                @ApiResponse(
                        responseCode = "200",
                        description = "Section settings updated successfully"),
                @ApiResponse(responseCode = "400", description = "Invalid section name or data"),
                @ApiResponse(
                        responseCode = "403",
                        description = "Access denied - Admin role required"),
                @ApiResponse(responseCode = "500", description = "Failed to save settings")
            })
    public ResponseEntity<Map<String, Object>> updateSettingsSection(
            @PathVariable String sectionName, @Valid @RequestBody Map<String, Object> sectionData) {
        try {
            if (sectionData == null || sectionData.isEmpty()) {
                return ResponseEntity.badRequest()
                        .body(Map.of("error", "No section data provided to update"));
            }

            if (!isValidSectionName(sectionName)) {
                return ResponseEntity.badRequest()
                        .body(
                                Map.of(
                                        "error",
                                        "Invalid section name: "
                                                + HtmlUtils.htmlEscape(sectionName)
                                                + ". Valid sections: "
                                                + String.join(", ", VALID_SECTION_NAMES)));
            }

            // Auto-enable premium features if license key is provided
            if ("premium".equalsIgnoreCase(sectionName) && sectionData.containsKey("key")) {
                Object keyValue = sectionData.get("key");
                if (keyValue != null && !keyValue.toString().trim().isEmpty()) {
                    // Automatically set enabled to true when a key is provided
                    sectionData.put("enabled", true);
                    log.info("Auto-enabling premium features because license key was provided");
                }
            }

            Map<String, Object> flattened = new LinkedHashMap<>();
            flattenSectionData(sectionName, sectionData, flattened, 1);

            // Validate every key before writing, so an invalid one cannot half-update the file.
            for (String fullKey : flattened.keySet()) {
                if (!isValidSettingKey(fullKey)) {
                    return ResponseEntity.badRequest()
                            .body(
                                    Map.of(
                                            "error",
                                            "Invalid setting key format: "
                                                    + HtmlUtils.htmlEscape(fullKey)));
                }
            }

            // Load once, apply all, save once instead of one full rewrite per leaf key.
            GeneralUtils.updateSettingsTransactional(flattened);

            for (Map.Entry<String, Object> entry : flattened.entrySet()) {
                String fullKey = entry.getKey();
                Object value = entry.getValue();
                log.info(
                        "Admin updating section setting: {} = {}",
                        fullKey,
                        logSafeValue(fullKey, value));
                applyLiveOrMarkPending(fullKey, value);
            }

            int updatedCount = flattened.size();

            String escapedSectionName = HtmlUtils.htmlEscape(sectionName);
            return ResponseEntity.ok(
                    Map.of(
                            "message",
                            String.format(
                                    "Successfully updated %d setting(s) in section '%s'. Changes will take"
                                            + " effect on application restart.",
                                    updatedCount, escapedSectionName)));

        } catch (IOException e) {
            log.error("Failed to save section settings to file: {}", e.getMessage(), e);
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(Map.of("error", GENERIC_FILE_ERROR));
        } catch (IllegalArgumentException e) {
            log.error("Invalid section data: {}", e.getMessage(), e);
            return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                    .body(Map.of("error", GENERIC_INVALID_SECTION));
        } catch (Exception e) {
            log.error("Unexpected error while updating section settings: {}", e.getMessage(), e);
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(Map.of("error", GENERIC_SERVER_ERROR));
        }
    }

    @GetMapping("/key/{key}")
    @Operation(
            summary = "Get specific setting value",
            description =
                    "Retrieve value for a specific setting key using dot notation. Admin access"
                            + " required.")
    @ApiResponses(
            value = {
                @ApiResponse(
                        responseCode = "200",
                        description = "Setting value retrieved successfully"),
                @ApiResponse(responseCode = "400", description = "Invalid setting key"),
                @ApiResponse(
                        responseCode = "403",
                        description = "Access denied - Admin role required")
            })
    public ResponseEntity<?> getSettingValue(@PathVariable String key) {
        try {
            if (!isValidSettingKey(key)) {
                return ResponseEntity.badRequest()
                        .body("Invalid setting key format: " + HtmlUtils.htmlEscape(key));
            }

            Object value = getSettingByKey(key);
            if (value == null) {
                return ResponseEntity.badRequest()
                        .body("Setting key not found: " + HtmlUtils.htmlEscape(key));
            }

            // Mask sensitive values before returning
            String keyName = key.contains(".") ? key.substring(key.lastIndexOf(".") + 1) : key;
            if (isSensitiveFieldWithPath(keyName, key)) {
                value = createMaskedValue(value);
            }

            log.debug("Admin requested setting: {}", key);
            return ResponseEntity.ok(new SettingValueResponse(key, value));
        } catch (IllegalArgumentException e) {
            log.error("Invalid setting key {}: {}", key, e.getMessage(), e);
            return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                    .body("Invalid setting key: " + HtmlUtils.htmlEscape(key));
        } catch (Exception e) {
            log.error("Error retrieving setting {}: {}", key, e.getMessage(), e);
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body("Failed to retrieve setting.");
        }
    }

    @PutMapping("/key/{key}")
    @Operation(
            summary = "Update specific setting value",
            description =
                    "Update value for a specific setting key using dot notation. Admin access"
                            + " required.")
    @ApiResponses(
            value = {
                @ApiResponse(responseCode = "200", description = "Setting updated successfully"),
                @ApiResponse(responseCode = "400", description = "Invalid setting key or value"),
                @ApiResponse(
                        responseCode = "403",
                        description = "Access denied - Admin role required"),
                @ApiResponse(responseCode = "500", description = "Failed to save setting")
            })
    public ResponseEntity<String> updateSettingValue(
            @PathVariable String key, @Valid @RequestBody UpdateSettingValueRequest request) {
        try {
            if (!isValidSettingKey(key)) {
                return ResponseEntity.badRequest()
                        .body("Invalid setting key format: " + HtmlUtils.htmlEscape(key));
            }

            Object value = request.getValue();

            // Prevent saving masked values for sensitive fields to avoid data loss
            if ("********".equals(value)) {
                String keyName = key.contains(".") ? key.substring(key.lastIndexOf(".") + 1) : key;
                if (isSensitiveFieldWithPath(keyName, key)) {
                    log.warn(
                            "Admin attempted to save masked value for sensitive field: {}. This operation is blocked to prevent data loss.",
                            key);
                    return ResponseEntity.badRequest()
                            .body(
                                    "Cannot save masked values for sensitive settings. Please provide the actual value.");
                }
            }

            log.info("Admin updating single setting: {} = {}", key, logSafeValue(key, value));
            GeneralUtils.saveKeyToSettings(key, value);

            applyLiveOrMarkPending(key, value);

            String escapedKey = HtmlUtils.htmlEscape(key);
            return ResponseEntity.ok(
                    String.format(
                            "Successfully updated setting '%s'. Changes will take effect on"
                                    + " application restart.",
                            escapedKey));

        } catch (IOException e) {
            log.error("Failed to save setting to file: {}", e.getMessage(), e);
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR).body(GENERIC_FILE_ERROR);
        } catch (IllegalArgumentException e) {
            log.error("Invalid setting key or value: {}", e.getMessage(), e);
            return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(GENERIC_INVALID_SETTING);
        } catch (Exception e) {
            log.error("Unexpected error while updating setting: {}", e.getMessage(), e);
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(GENERIC_SERVER_ERROR);
        }
    }

    @GetMapping("/mcp/preflight")
    @Operation(
            summary = "Check whether MCP clients can connect",
            description =
                    "Probes the current MCP configuration, and the external IdP when one is used, for what OAuth-only clients such as ChatGPT and Claude need: reachable metadata, client registration, PKCE, signing keys, token audience and account binding. Admin access required.")
    @ApiResponses(
            value = {
                @ApiResponse(responseCode = "200", description = "Preflight result"),
                @ApiResponse(
                        responseCode = "403",
                        description = "Access denied - Admin role required")
            })
    public ResponseEntity<Map<String, Object>> mcpPreflight() {
        return ResponseEntity.ok(mcpPreflightService.run());
    }

    @PostMapping("/check-issuer")
    @Operation(
            summary = "Check an OpenID Connect issuer answers discovery",
            description =
                    "Fetches <issuer>/.well-known/openid-configuration so a mistyped or"
                            + " unreachable issuer is caught before it is saved. Admin access"
                            + " required.")
    @ApiResponses(
            value = {
                @ApiResponse(responseCode = "200", description = "Check completed"),
                @ApiResponse(
                        responseCode = "403",
                        description = "Access denied - Admin role required")
            })
    public ResponseEntity<Map<String, Object>> checkIssuer(
            @RequestBody Map<String, String> request) {
        String issuer = request.get("issuer");
        return ResponseEntity.ok(
                Map.of("reachable", issuerDiscoveryProbe.answersDiscovery(issuer)));
    }

    @PostMapping("/setup-complete")
    @Operation(
            summary = "Mark first-run setup as complete",
            description =
                    "Records that an admin has finished the first-run setup wizard, so it is not"
                            + " shown again. Applies immediately, without a restart. Admin access"
                            + " required. The response says whether it also reached the settings"
                            + " file; when it did not, setup is complete until the next restart.")
    @ApiResponses(
            value = {
                @ApiResponse(responseCode = "200", description = "Setup marked complete"),
                @ApiResponse(
                        responseCode = "403",
                        description = "Access denied - Admin role required")
            })
    public ResponseEntity<Map<String, Object>> completeSetup() {
        // In memory first: the wizard must not come back because the settings file is
        // read-only or the follow-up restart fails. The file only decides the next boot.
        applicationProperties.getSystem().setSetupCompleted(true);
        try {
            GeneralUtils.saveKeyToSettings("system.setupCompleted", true);
        } catch (IOException e) {
            log.warn(
                    "Setup is complete for this run but could not be recorded in the settings"
                            + " file: {}",
                    e.getMessage());
            return ResponseEntity.ok(
                    Map.of(
                            "message",
                            "Setup marked complete until the next restart.",
                            "persisted",
                            false));
        }
        return ResponseEntity.ok(Map.of("message", "Setup marked complete.", "persisted", true));
    }

    @PostMapping("/restart")
    @Operation(
            summary = "Restart the application",
            description =
                    "Triggers a graceful restart of the Spring Boot application to apply pending settings changes. Uses a restart helper to ensure proper restart. Admin access required.")
    @ApiResponses(
            value = {
                @ApiResponse(responseCode = "200", description = "Restart initiated successfully"),
                @ApiResponse(
                        responseCode = "403",
                        description = "Access denied - Admin role required"),
                @ApiResponse(responseCode = "500", description = "Failed to initiate restart")
            })
    public ResponseEntity<Map<String, Object>> restartApplication() {
        try {
            log.warn("Admin initiated application restart");

            // Get paths to current JAR and restart helper
            Path appJar = JarPathUtil.currentJar();
            Path helperJar = JarPathUtil.restartHelperJar();

            if (appJar == null) {
                log.error("Cannot restart: not running from JAR (likely development mode)");
                return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                        .body(
                                Map.of(
                                        "error",
                                        "Restart not available in development mode. Please restart the application manually."));
            }

            if (helperJar == null || !Files.isRegularFile(helperJar)) {
                log.error("Cannot restart: restart-helper.jar not found at expected location");
                return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                        .body(
                                Map.of(
                                        "error",
                                        "Restart helper not found. Cannot perform application restart."));
            }

            // Get current application arguments
            List<String> appArgs = AppArgsCapture.APP_ARGS.get();

            // Write args to temp file to avoid command-line quoting issues
            Path argsFile = Files.createTempFile("stirling-app-args-", ".txt");
            Files.write(argsFile, appArgs, StandardCharsets.UTF_8);

            // Get current process PID and java executable
            long pid = ProcessHandle.current().pid();
            String javaBin = JarPathUtil.javaExecutable();

            // Build command to launch restart helper
            List<String> cmd = new ArrayList<>();
            cmd.add(javaBin);
            cmd.add("-jar");
            cmd.add(helperJar.toString());
            cmd.add("--pid");
            cmd.add(Long.toString(pid));
            cmd.add("--app");
            cmd.add(appJar.toString());
            cmd.add("--argsFile");
            cmd.add(argsFile.toString());
            cmd.add("--backoffMs");
            cmd.add("1000");

            log.info("Launching restart helper: {}", String.join(" ", cmd));

            // Launch restart helper process
            new ProcessBuilder(cmd)
                    .directory(appJar.getParent().toFile())
                    .inheritIO() // Forward logs
                    .start();

            // Clear pending changes since we're restarting
            pendingChanges.clear();

            // Give the HTTP response time to complete, then exit
            Thread.ofVirtual()
                    .start(
                            () -> {
                                try {
                                    Thread.sleep(1000);
                                    log.info("Shutting down for restart...");
                                    SpringApplication.exit(applicationContext, () -> 0);
                                    System.exit(0);
                                } catch (InterruptedException e) {
                                    log.error("Restart interrupted: {}", e.getMessage(), e);
                                    Thread.currentThread().interrupt();
                                }
                            });

            return ResponseEntity.ok(
                    Map.of(
                            "message",
                            "Application restart initiated. The server will be back online shortly."));

        } catch (Exception e) {
            log.error("Failed to initiate restart: {}", e.getMessage(), e);
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(
                            Map.of(
                                    "error",
                                    "Failed to initiate application restart: " + e.getMessage()));
        }
    }

    /**
     * Track a saved setting as awaiting restart, unless the running config can take it now. The
     * User Preferences defaults are read per request by /config/app-config, so setting them on the
     * live bean is enough and the admin doesn't need a restart to enforce "Hide unavailable tools".
     */
    private void applyLiveOrMarkPending(String key, Object value) {
        if (applyLive(key, value)) {
            pendingChanges.remove(key);
        } else {
            // pendingChanges is a ConcurrentHashMap and rejects null values.
            pendingChanges.put(key, value != null ? value : "");
        }
    }

    private boolean applyLive(String key, Object value) {
        ApplicationProperties.Ui ui = applicationProperties.getUi();
        Boolean flag = parseBoolean(value);
        switch (key) {
            case "ui.defaultHideUnavailableTools" -> {
                if (flag == null) return false;
                ui.setDefaultHideUnavailableTools(flag);
            }
            case "ui.defaultHideUnavailableConversions" -> {
                if (flag == null) return false;
                ui.setDefaultHideUnavailableConversions(flag);
            }
            case "ui.defaultToolPanelMode" -> {
                if (!(value instanceof String mode)) return false;
                ui.setDefaultToolPanelMode(mode);
            }
            case "ui.defaultStartupView" -> {
                if (!(value instanceof String view)) return false;
                ui.setDefaultStartupView(view);
            }
            case "security.signing.defaultLevel" -> {
                if (!isSignatureLevel(value, true)) return false;
                applicationProperties.getSecurity().getSigning().setDefaultLevel(value.toString());
            }
            case "security.signing.minimumLevel" -> {
                if (!isSignatureLevel(value, false)) return false;
                applicationProperties.getSecurity().getSigning().setMinimumLevel(value.toString());
            }
            case "security.timestamp.defaultTsaUrl" -> {
                if (!(value instanceof String url)
                        || !url.strip().toLowerCase(Locale.ROOT).matches("https?://.+")) {
                    return false;
                }
                applicationProperties.getSecurity().getTimestamp().setDefaultTsaUrl(url.strip());
            }
            default -> {
                return false;
            }
        }
        return true;
    }

    private static boolean isSignatureLevel(Object value, boolean automaticAllowed) {
        if (!(value instanceof String level) || level.isBlank()) return false;
        if (automaticAllowed && SignatureLevelPolicy.AUTOMATIC.equalsIgnoreCase(level.strip())) {
            return true;
        }
        try {
            PadesLevel.parse(level);
            return true;
        } catch (IllegalArgumentException e) {
            return false;
        }
    }

    private static Boolean parseBoolean(Object value) {
        if (value instanceof Boolean b) return b;
        if (value instanceof String s) {
            if ("true".equalsIgnoreCase(s.trim())) return true;
            if ("false".equalsIgnoreCase(s.trim())) return false;
        }
        return null;
    }

    /**
     * Forward pending {@code aiEngine.*} changes to the engine after a save. Sends all accumulated
     * pending changes, not just this save's: the running bean doesn't reflect unrestarted values.
     */
    private void maybePushAiEngineLive(Map<String, Object> changedSettings) {
        boolean aiChangedNow =
                changedSettings.keySet().stream().anyMatch(k -> k.startsWith("aiEngine."));
        if (!aiChangedNow) {
            return;
        }
        Map<String, Object> aiEnginePending = new HashMap<>();
        for (Map.Entry<String, Object> entry : pendingChanges.entrySet()) {
            if (entry.getKey().startsWith("aiEngine.")) {
                aiEnginePending.put(entry.getKey(), entry.getValue());
            }
        }
        if (!aiEnginePending.isEmpty()) {
            aiEngineConfigSync.pushLiveAfterSave(aiEnginePending);
        }
    }

    private Object getSectionData(String sectionName) {
        if (sectionName == null || sectionName.trim().isEmpty()) {
            return null;
        }

        return switch (sectionName.toLowerCase()) {
            case "security" -> applicationProperties.getSecurity();
            case "system" -> applicationProperties.getSystem();
            case "ui" -> applicationProperties.getUi();
            case "endpoints" -> applicationProperties.getEndpoints();
            case "metrics" -> applicationProperties.getMetrics();
            case "mail" -> applicationProperties.getMail();
            case "storage" -> applicationProperties.getStorage();
            case "premium" -> applicationProperties.getPremium();
            case "processexecutor", "processExecutor" -> applicationProperties.getProcessExecutor();
            case "autopipeline", "autoPipeline" -> applicationProperties.getAutoPipeline();
            case "legal" -> applicationProperties.getLegal();
            case "telegram" -> applicationProperties.getTelegram();
            case "aiengine", "aiEngine" -> applicationProperties.getAiEngine();
            case "mcp" -> applicationProperties.getMcp();
            case "policies" -> applicationProperties.getPolicies();
            default -> null;
        };
    }

    private boolean isValidSectionName(String sectionName) {
        return getSectionData(sectionName) != null;
    }

    private static final java.util.Set<String> VALID_SECTION_NAMES =
            java.util.Set.of(
                    "security",
                    "system",
                    "ui",
                    "endpoints",
                    "metrics",
                    "mail",
                    "storage",
                    "premium",
                    "processExecutor",
                    "processexecutor",
                    "autoPipeline",
                    "autopipeline",
                    "legal",
                    "telegram",
                    "aiEngine",
                    "aiengine",
                    "mcp",
                    "policies");

    // Pattern to validate safe property paths - only alphanumeric, dots, and underscores
    private static final Pattern SAFE_KEY_PATTERN =
            RegexPatternUtils.getInstance().getPattern("^[a-zA-Z0-9._]+$");
    private static final int MAX_NESTING_DEPTH = 10;

    // Security: Generic error messages to prevent information disclosure
    private static final String GENERIC_INVALID_SETTING = "Invalid setting key or value.";
    private static final String GENERIC_INVALID_SECTION = "Invalid section data provided.";
    private static final String GENERIC_SERVER_ERROR = "Internal server error occurred.";
    private static final String GENERIC_FILE_ERROR =
            "Failed to save settings to configuration file.";

    private boolean isValidSettingKey(String key) {
        if (key == null || key.trim().isEmpty()) {
            return false;
        }

        // Check against pattern to prevent injection attacks
        if (!SAFE_KEY_PATTERN.matcher(key).matches()) {
            return false;
        }

        // Prevent excessive nesting depth
        String[] parts = key.split("\\.");
        if (parts.length > MAX_NESTING_DEPTH) {
            return false;
        }

        // Ensure first part is a valid section name
        if (parts.length > 0 && !VALID_SECTION_NAMES.contains(parts[0].toLowerCase())) {
            return false;
        }

        return true;
    }

    /**
     * Minimum accepted value per bounded {@code aiEngine.*} numeric. A saved out-of-range value
     * would make the engine reject every later push, including the one that fixes it.
     */
    private static final Map<String, Integer> AI_ENGINE_NUMERIC_MINIMUMS =
            Map.of(
                    "aiEngine.models.smartMaxTokens", 1,
                    "aiEngine.models.fastMaxTokens", 1,
                    "aiEngine.rag.topK", 1,
                    "aiEngine.rag.maxSearches", 0,
                    "aiEngine.limits.maxPages", 1,
                    "aiEngine.limits.maxCharacters", 1,
                    "aiEngine.limits.modelMaxConcurrency", 1);

    private String validateAiEngineNumericSetting(String key, Object value) {
        Integer min = AI_ENGINE_NUMERIC_MINIMUMS.get(key);
        if (min == null || value == null) {
            return null;
        }
        long parsed;
        if (value instanceof Number number) {
            parsed = number.longValue();
        } else {
            try {
                parsed = Long.parseLong(value.toString().trim());
            } catch (NumberFormatException e) {
                return key + " must be a whole number";
            }
        }
        return parsed < min ? key + " must be at least " + min : null;
    }

    private String validatePipelinePathSetting(String key, Object value) {
        // Validate pipeline path settings
        if (key.startsWith("system.customPaths.pipeline.watchedFoldersDirs")
                && value instanceof java.util.List) {
            @SuppressWarnings("unchecked")
            java.util.List<String> paths = (java.util.List<String>) value;

            // Check for empty or all-blank paths
            if (paths.isEmpty()) {
                return null; // Empty is OK, will use default
            }

            // Validate each path
            java.util.Set<String> normalizedPaths = new java.util.HashSet<>();
            for (String path : paths) {
                if (path != null && !path.trim().isEmpty()) {
                    try {
                        java.nio.file.Path normalized =
                                java.nio.file.Path.of(path.trim()).toAbsolutePath().normalize();
                        String normalizedStr = normalized.toString();

                        // Check for duplicates
                        if (normalizedPaths.contains(normalizedStr)) {
                            return "Duplicate path detected: " + path;
                        }
                        normalizedPaths.add(normalizedStr);
                    } catch (java.nio.file.InvalidPathException e) {
                        return "Invalid path: " + path + " - " + e.getMessage();
                    }
                }
            }

            // Check for overlapping paths
            java.util.List<String> pathList = new java.util.ArrayList<>(normalizedPaths);
            for (int i = 0; i < pathList.size(); i++) {
                java.nio.file.Path path1 = java.nio.file.Path.of(pathList.get(i));
                for (int j = i + 1; j < pathList.size(); j++) {
                    java.nio.file.Path path2 = java.nio.file.Path.of(pathList.get(j));
                    if (path1.startsWith(path2) || path2.startsWith(path1)) {
                        return "Overlapping paths detected: " + path1 + " and " + path2;
                    }
                }
            }
        }

        return null; // Valid
    }

    private Object getSettingByKey(String key) {
        if (key == null || key.trim().isEmpty()) {
            return null;
        }

        String[] parts = key.split("\\.", 2);
        if (parts.length < 2) {
            return null;
        }

        String sectionName = parts[0];
        String propertyPath = parts[1];
        Object section = getSectionData(sectionName);

        if (section == null) {
            return null;
        }

        try {
            return getNestedProperty(section, propertyPath, 0);
        } catch (NoSuchFieldException | IllegalAccessException e) {
            log.warn("Failed to get nested property {}: {}", key, e.getMessage());
            return null;
        }
    }

    private Object getNestedProperty(Object obj, String propertyPath, int depth)
            throws NoSuchFieldException, IllegalAccessException {
        if (obj == null) {
            return null;
        }

        // Prevent excessive recursion depth
        if (depth > MAX_NESTING_DEPTH) {
            throw new IllegalAccessException("Maximum nesting depth exceeded");
        }

        try {
            // Use Jackson ObjectMapper for safer property access
            @SuppressWarnings("unchecked")
            Map<String, Object> objectMap = objectMapper.convertValue(obj, Map.class);

            String[] parts = propertyPath.split("\\.", 2);
            String currentProperty = parts[0];

            if (!objectMap.containsKey(currentProperty)) {
                throw new NoSuchFieldException("Property not found: " + currentProperty);
            }

            Object value = objectMap.get(currentProperty);

            if (parts.length == 1) {
                return value;
            } else {
                return getNestedProperty(value, parts[1], depth + 1);
            }
        } catch (IllegalArgumentException e) {
            // If Jackson fails, the property doesn't exist or isn't accessible
            throw new NoSuchFieldException("Property not accessible: " + propertyPath);
        }
    }

    /**
     * Recursively mask sensitive fields in settings map. Sensitive fields are replaced with a
     * status indicator showing if they're configured.
     */
    private Map<String, Object> maskSensitiveFields(Map<String, Object> settings) {
        return maskSensitiveFieldsWithPath(settings, "");
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> maskSensitiveFieldsWithPath(
            Map<String, Object> settings, String path) {
        Map<String, Object> masked = new HashMap<>();

        for (Map.Entry<String, Object> entry : settings.entrySet()) {
            String key = entry.getKey();
            Object value = entry.getValue();
            String currentPath = path.isEmpty() ? key : path + "." + key;

            if (value instanceof Map) {
                // Recursively mask nested objects
                masked.put(
                        key, maskSensitiveFieldsWithPath((Map<String, Object>) value, currentPath));
            } else if (isSensitiveFieldWithPath(key, currentPath)) {
                // Mask sensitive fields with status indicator
                masked.put(key, createMaskedValue(value));
            } else {
                // Keep non-sensitive fields as-is
                masked.put(key, value);
            }
        }

        return masked;
    }

    /**
     * Value to log for a settings key, with secrets redacted: API keys, client secrets, mail
     * passwords and the licence key travel this path and must not land in the log in cleartext. The
     * licence key stays readable in the settings UI, so it is redacted here rather than by {@link
     * #isSensitiveFieldWithPath}.
     */
    private Object logSafeValue(String key, Object value) {
        String leaf = key.contains(".") ? key.substring(key.lastIndexOf('.') + 1) : key;
        return "premium.key".equalsIgnoreCase(key) || isSensitiveFieldWithPath(leaf, key)
                ? "<redacted>"
                : value;
    }

    /** Check if a field name indicates sensitive data with full path context */
    private boolean isSensitiveFieldWithPath(String fieldName, String fullPath) {
        String lowerField = fieldName.toLowerCase();
        String lowerPath = fullPath.toLowerCase();

        if ("honorownerpasswords".equals(lowerField)) {
            return false;
        }

        // Don't mask premium.key specifically
        if ("key".equals(lowerField) && "premium.key".equals(lowerPath)) {
            return false;
        }

        // Direct match with sensitive field names
        if (SENSITIVE_FIELD_NAMES.contains(lowerField)) {
            return true;
        }

        // Match secret-bearing names (apikey covers provider creds). "token" is a suffix
        // match only, so it doesn't swallow numeric fields like smartMaxTokens.
        return lowerField.contains("password")
                || lowerField.contains("secret")
                || lowerField.contains("apikey")
                || lowerField.endsWith("token");
    }

    /** Create a masked representation for sensitive fields */
    private Object createMaskedValue(Object originalValue) {
        if (originalValue == null
                || (originalValue instanceof String && ((String) originalValue).trim().isEmpty())) {
            return originalValue; // Keep empty/null values as-is
        } else {
            return "********";
        }
    }

    /** Merge pending changes into the settings map using dot notation keys */
    @SuppressWarnings("unchecked")
    private Map<String, Object> mergePendingChanges(
            Map<String, Object> settings, Map<String, Object> pendingChanges) {
        // Create a deep copy of the settings to avoid modifying the original
        Map<String, Object> mergedSettings = new HashMap<>(settings);

        for (Map.Entry<String, Object> pendingEntry : pendingChanges.entrySet()) {
            String dotNotationKey = pendingEntry.getKey();
            Object pendingValue = pendingEntry.getValue();

            // Split the dot notation key into parts
            String[] keyParts = dotNotationKey.split("\\.");

            // Navigate to the parent object and set the value
            Map<String, Object> currentMap = mergedSettings;

            // Navigate through all parts except the last one
            for (int i = 0; i < keyParts.length - 1; i++) {
                String keyPart = keyParts[i];

                // Get or create the nested map
                Object nested = currentMap.get(keyPart);
                if (!(nested instanceof Map)) {
                    // Create a new nested map if it doesn't exist or isn't a map
                    nested = new HashMap<String, Object>();
                    currentMap.put(keyPart, nested);
                }
                currentMap = (Map<String, Object>) nested;
            }

            // Set the final value
            String finalKey = keyParts[keyParts.length - 1];
            currentMap.put(finalKey, pendingValue);
        }

        return mergedSettings;
    }

    /**
     * Extract pending changes for a specific section
     *
     * @param sectionName The section name (e.g., "security", "system")
     * @return Map of pending changes with nested structure for this section
     */
    @SuppressWarnings("unchecked")
    private Map<String, Object> extractPendingForSection(String sectionName) {
        Map<String, Object> result = new HashMap<>();
        String sectionPrefix = sectionName.toLowerCase() + ".";

        // Find all pending changes for this section
        for (Map.Entry<String, Object> entry : pendingChanges.entrySet()) {
            String pendingKey = entry.getKey();

            if (pendingKey.toLowerCase().startsWith(sectionPrefix)) {
                // Extract the path within the section (e.g., "security.enableLogin" ->
                // "enableLogin")
                String pathInSection = pendingKey.substring(sectionPrefix.length());
                Object pendingValue = entry.getValue();

                // Build nested structure from dot notation
                setNestedValue(result, pathInSection, pendingValue);
            }
        }

        return result;
    }

    /**
     * Flattens a section payload to dotted leaf keys. The UI submits only the fields it changed, so
     * a nested block arrives as a partial map - keeping it whole would make {@link #pendingChanges}
     * forget the siblings a previous save of the same block set.
     */
    private void flattenSectionData(
            String prefix,
            Map<String, Object> sectionData,
            Map<String, Object> flattened,
            int depth) {
        if (depth >= MAX_NESTING_DEPTH) {
            throw new IllegalArgumentException("Maximum nesting depth exceeded");
        }
        for (Map.Entry<String, Object> entry : sectionData.entrySet()) {
            String key = prefix + "." + entry.getKey();
            Object value = entry.getValue();
            if (value instanceof Map<?, ?> nested && !nested.isEmpty()) {
                @SuppressWarnings("unchecked")
                Map<String, Object> nestedMap = (Map<String, Object>) nested;
                flattenSectionData(key, nestedMap, flattened, depth + 1);
            } else {
                flattened.put(key, value);
            }
        }
    }

    /**
     * Set a value in a nested map using dot notation
     *
     * @param map The root map
     * @param dotPath The dot notation path (e.g., "oauth2.clientSecret")
     * @param value The value to set
     */
    @SuppressWarnings("unchecked")
    private void setNestedValue(Map<String, Object> map, String dotPath, Object value) {
        String[] parts = dotPath.split("\\.");
        Map<String, Object> current = map;

        // Navigate/create nested maps for all parts except the last
        for (int i = 0; i < parts.length - 1; i++) {
            String part = parts[i];
            Object nested = current.get(part);

            if (!(nested instanceof Map)) {
                nested = new HashMap<String, Object>();
                current.put(part, nested);
            }

            current = (Map<String, Object>) nested;
        }

        // Set the final value
        current.put(parts[parts.length - 1], value);
    }
}
