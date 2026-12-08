package stirling.software.proprietary.mcp.catalog;

import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

import org.eclipse.microprofile.openapi.annotations.Operation;

import io.quarkus.runtime.StartupEvent;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.event.Observes;
import jakarta.enterprise.inject.Instance;
import jakarta.inject.Inject;

import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.config.EndpointConfiguration;
import stirling.software.common.annotations.ConditionalOnProperty;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.util.Beans;
import stirling.software.common.web.EndpointRegistry;
import stirling.software.common.web.mvc.HandlerMethod;
import stirling.software.common.web.mvc.MethodParameter;

import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * Discovers MCP-exposable operations and caches a per-op {@link OperationMeta}. Built at startup
 * from {@link EndpointRegistry} and filtered on read by {@link
 * EndpointConfiguration#isEndpointEnabledForUri}. AI tools are the Java {@code /api/v1/ai/tools/*}
 * endpoints, so they bill and authorize like any other call.
 */
@Slf4j
@ApplicationScoped
@ConditionalOnProperty(name = "mcp.enabled", havingValue = "true")
public class McpToolCatalog {

    private static final String WRITE_SCOPE = "mcp.tools.write";
    // Endpoints outside the category prefixes that chat apps should still have.
    private static final Map<String, String> EXTRA_OPS =
            Map.of(
                    "/api/v1/form/fill", "fill-form",
                    "/api/v1/form/fields", "list-form-fields");

    private final EndpointRegistry endpointRegistry;
    private final EndpointConfiguration endpointConfiguration;
    private final ApplicationProperties applicationProperties;
    private final SimpleSchemaGenerator schemaGenerator;
    private final ObjectMapper objectMapper;
    private final McpSchemaAdjuster adjuster;

    // Concurrent: written on the boot thread, read on request threads.
    private final Map<String, OperationMeta> pdfOps = new ConcurrentHashMap<>();

    public McpToolCatalog(
            EndpointRegistry endpointRegistry,
            EndpointConfiguration endpointConfiguration,
            ApplicationProperties applicationProperties,
            ObjectMapper objectMapper) {
        this(endpointRegistry, endpointConfiguration, applicationProperties, objectMapper, null);
    }

    @Inject
    public McpToolCatalog(
            EndpointRegistry endpointRegistry,
            EndpointConfiguration endpointConfiguration,
            ApplicationProperties applicationProperties,
            ObjectMapper objectMapper,
            Instance<McpSchemaAdjuster> adjuster) {
        this.endpointRegistry = endpointRegistry;
        this.endpointConfiguration = endpointConfiguration;
        this.applicationProperties = applicationProperties;
        this.schemaGenerator = new SimpleSchemaGenerator(objectMapper);
        this.objectMapper = objectMapper;
        this.adjuster = adjuster == null ? null : Beans.getIfAvailable(adjuster);
    }

    /** The operation fitted to this server, e.g. without signing options it can't use. */
    private OperationMeta fitted(OperationMeta meta) {
        return adjuster == null ? meta : adjuster.adjust(meta);
    }

    /**
     * Never offered to chat apps, whatever the allow and block lists say: url-to-pdf fetches any
     * URL the model names, and a prompt hidden in a document can choose that URL.
     */
    static final Set<String> NEVER_EXPOSED = Set.of("url-to-pdf");

    /** Admin tool filter: non-empty allow list is a whitelist; block list always removes. */
    private boolean isOperationAllowed(String id) {
        if (NEVER_EXPOSED.contains(id)) {
            return false;
        }
        ApplicationProperties.Mcp mcp = applicationProperties.getMcp();
        List<String> allowed = mcp.getAllowedOperations();
        List<String> blocked = mcp.getBlockedOperations();
        if (blocked != null && blocked.contains(id)) {
            return false;
        }
        if (allowed != null && !allowed.isEmpty()) {
            return allowed.contains(id);
        }
        return true;
    }

    public void discover(@Observes StartupEvent startupEvent) {
        pdfOps.clear();
        for (EndpointRegistry.Endpoint e : endpointRegistry.getEndpoints()) {
            indexOne(e);
        }
        log.info("MCP tool catalog discovered {} PDF operation(s)", pdfOps.size());
    }

    private void indexOne(EndpointRegistry.Endpoint endpoint) {
        // Spring's direct paths: templated URLs are never tools
        if (endpoint.path().contains("{") || !isInvocableMethod(endpoint.httpMethods())) {
            return;
        }
        HandlerMethod handler = new HandlerMethod(endpoint.resourceClass(), endpoint.method());
        for (String pattern : Set.of(endpoint.path())) {
            String extra = EXTRA_OPS.get(pattern);
            if (extra != null) {
                pdfOps.putIfAbsent(
                        extra, buildMeta(extra, OperationCategory.MISC, pattern, handler));
                continue;
            }
            OperationCategory category = OperationCategory.fromUrl(pattern);
            if (category == null) {
                continue;
            }
            String opId = extractOpId(pattern, category);
            if (opId == null) {
                continue;
            }
            OperationMeta meta = buildMeta(opId, category, pattern, handler);
            // First handler wins on duplicate URLs.
            pdfOps.putIfAbsent(opId, meta);
        }
    }

    private OperationMeta buildMeta(
            String opId, OperationCategory category, String url, HandlerMethod handler) {
        Method method = handler.getMethod();
        Operation opAnno = method.getAnnotation(Operation.class);
        String summary =
                opAnno != null && !opAnno.summary().isBlank()
                        ? opAnno.summary()
                        : prettifyOpId(opId);
        ObjectNode schema = paramSchemaFor(handler);
        // Every mutating endpoint requires the write scope.
        return new OperationMeta(
                opId,
                category,
                summary,
                schema,
                WRITE_SCOPE,
                OperationMeta.Target.JAVA_ENDPOINT,
                url,
                handler);
    }

    private ObjectNode paramSchemaFor(HandlerMethod handler) {
        Optional<Class<?>> bodyType = firstComplexParamType(handler);
        if (bodyType.isPresent()) {
            ObjectNode schema = schemaGenerator.toSchema(bodyType.get());
            ObjectNode requestParams = schemaGenerator.forRequestParams(handler.getMethod());
            if (requestParams != null) {
                ObjectNode properties = (ObjectNode) schema.get("properties");
                requestParams
                        .get("properties")
                        .properties()
                        .forEach(
                                entry -> {
                                    if (!properties.has(entry.getKey())) {
                                        properties.set(entry.getKey(), entry.getValue());
                                    }
                                });
                Set<String> requiredNames = new LinkedHashSet<>();
                schema.path("required").forEach(value -> requiredNames.add(value.asText()));
                requestParams.path("required").forEach(value -> requiredNames.add(value.asText()));
                if (!requiredNames.isEmpty()) {
                    ArrayNode required = schema.putArray("required");
                    requiredNames.forEach(required::add);
                }
            }
            return schema;
        }
        ObjectNode fromParams = schemaGenerator.forRequestParams(handler.getMethod());
        return fromParams != null ? fromParams : emptyObjectSchema();
    }

    private ObjectNode emptyObjectSchema() {
        ObjectNode out = objectMapper.createObjectNode();
        out.put("type", "object");
        out.put("additionalProperties", true);
        return out;
    }

    private Optional<Class<?>> firstComplexParamType(HandlerMethod handler) {
        for (MethodParameter p : handler.getMethodParameters()) {
            Class<?> type = p.getParameterType();
            if (type.isPrimitive()
                    || type.isArray()
                    || type == String.class
                    || type.getName().startsWith("java.")) {
                continue;
            }
            // Skip framework-bound types (servlet, uploads, JAX-RS context).
            String pkg = type.getPackageName();
            if (pkg.startsWith("jakarta.")
                    || pkg.startsWith("org.jboss.")
                    || pkg.startsWith("io.vertx.")
                    || pkg.equals("stirling.software.common.web")) {
                continue;
            }
            return Optional.of(type);
        }
        return Optional.empty();
    }

    public List<OperationMeta> enabledOps(OperationCategory category) {
        List<OperationMeta> out = new ArrayList<>();
        for (OperationMeta m : pdfOps.values()) {
            if (m.category() == category && isEnabled(m)) {
                out.add(fitted(m));
            }
        }
        out.sort((a, b) -> a.id().compareTo(b.id()));
        return out;
    }

    public Optional<OperationMeta> findByOperationId(String id) {
        OperationMeta meta = pdfOps.get(id);
        return meta != null && isEnabled(meta) ? Optional.of(fitted(meta)) : Optional.empty();
    }

    private boolean isEnabled(OperationMeta meta) {
        return isOperationAllowed(meta.id())
                && endpointConfiguration.isEndpointEnabledForUri(meta.endpointPath())
                && (meta.category() != OperationCategory.AI || isAiToolEnabled(meta.id()));
    }

    /** Mirrors AiFeatureGate, so a switched-off AI tool is hidden rather than failing. */
    private boolean isAiToolEnabled(String id) {
        ApplicationProperties.AiEngine ai = applicationProperties.getAiEngine();
        if (ai == null || !ai.isEnabled()) {
            return false;
        }
        ApplicationProperties.AiEngine.Features features = ai.getFeatures();
        return switch (id) {
            case "create-pdf-from-html-agent" -> features.isCreatePdf();
            case "math-auditor-agent" -> features.isMathAuditor();
            case "pdf-comment-agent" -> features.isPdfComment();
            case "classify-and-label" -> features.isClassify();
            default -> false;
        };
    }

    /** Only POST/PUT endpoints are exposed as tools; DELETE and GET are excluded. */
    static boolean isInvocableMethod(Set<String> methods) {
        return methods.contains("POST") || methods.contains("PUT");
    }

    static String extractOpId(String pattern, OperationCategory category) {
        if (category.urlPrefix() == null || !pattern.startsWith(category.urlPrefix())) {
            return null;
        }
        String tail = pattern.substring(category.urlPrefix().length());
        if (tail.isBlank() || tail.contains("{")) {
            return null;
        }
        if (category == OperationCategory.CONVERT) {
            // Conversions are /convert/{from}/{to}: "pdf/word" becomes "pdf-to-word".
            String[] parts = tail.split("/", -1);
            boolean editorInternal = tail.contains("text-editor");
            return parts.length == 2
                            && !parts[0].isEmpty()
                            && !parts[1].isEmpty()
                            && !editorInternal
                    ? parts[0] + "-to-" + parts[1]
                    : null;
        }
        // Skip nested paths elsewhere.
        return tail.contains("/") ? null : tail;
    }

    /**
     * The id of the operation behind an endpoint path when chat apps may not run it, e.g. a saved
     * automation's url-to-pdf step; empty for allowed operations and paths MCP doesn't know.
     */
    public Optional<String> refusedOperationAt(String path) {
        if (path == null) {
            return Optional.empty();
        }
        for (OperationMeta meta : pdfOps.values()) {
            if (path.equals(meta.endpointPath()) && !isOperationAllowed(meta.id())) {
                return Optional.of(meta.id());
            }
        }
        return Optional.empty();
    }

    /** The enabled, allowed operation behind an endpoint path, e.g. a stored pipeline step. */
    public Optional<OperationMeta> findByEndpointPath(String path) {
        if (path == null) {
            return Optional.empty();
        }
        for (OperationMeta meta : pdfOps.values()) {
            if (path.equals(meta.endpointPath())) {
                return findByOperationId(meta.id());
            }
        }
        return Optional.empty();
    }

    private static String prettifyOpId(String id) {
        return id.replace('-', ' ');
    }

    public Map<String, OperationMeta> snapshotPdfOps() {
        return new LinkedHashMap<>(pdfOps);
    }
}
