package stirling.software.common.service;

import java.lang.reflect.Method;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.TreeMap;

import io.quarkus.runtime.StartupEvent;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.event.Observes;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.model.tool.ToolIOSource;
import stirling.software.common.model.tool.ToolIOSpec;
import stirling.software.common.web.EndpointRegistry;
import stirling.software.common.web.EndpointRegistry.Endpoint;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.PathTemplate;

/**
 * Reads every {@link ToolIO} declaration off its handler method at startup and serves it by
 * endpoint path. Replaces parsing the same information out of the description prose, which meant
 * fetching our own {@code /v1/api-docs} over HTTP first.
 */
@Slf4j
@ApplicationScoped
public class ToolIORegistry implements ToolMetadataService, ToolIOSource {

    private final EndpointRegistry endpointRegistry;

    // Written on the startup thread, read on request threads; volatile for safe publication.
    private volatile Map<String, ToolIOSpec> specsByPath = Map.of();

    // POST endpoints InternalApiClient may dispatch to, declared or not.
    private volatile Set<String> dispatchablePaths = Set.of();
    private volatile List<PathTemplate> dispatchablePatterns = List.of();
    private volatile Map<PathTemplate, ToolIOSpec> patternedSpecs = Map.of();

    public ToolIORegistry(EndpointRegistry endpointRegistry) {
        this.endpointRegistry = endpointRegistry;
    }

    /** A registry over known declarations rather than ones discovered from the context. */
    static ToolIORegistry forSpecs(Map<String, ToolIOSpec> specs) {
        ToolIORegistry registry = new ToolIORegistry(null);
        registry.specsByPath = Map.copyOf(specs);
        return registry;
    }

    void onStart(@Observes StartupEvent startupEvent) {
        discoverToolIO(endpointRegistry.getEndpoints());
    }

    public void discoverToolIO(List<Endpoint> endpoints) {
        Map<String, ToolIOSpec> discovered = new TreeMap<>();
        Set<String> dispatchable = new HashSet<>();
        for (Endpoint endpoint : endpoints) {
            register(discovered, endpoint);
            registerDispatchable(dispatchable, endpoint);
        }
        specsByPath = Map.copyOf(discovered);
        dispatchablePaths = Set.copyOf(dispatchable);
        dispatchablePatterns =
                dispatchable.stream()
                        .filter(ToolIORegistry::hasPattern)
                        .map(PathTemplate::parse)
                        .toList();
        Map<PathTemplate, ToolIOSpec> patterns = new java.util.HashMap<>();
        discovered.forEach(
                (path, spec) -> {
                    if (hasPattern(path)) patterns.put(PathTemplate.parse(path), spec);
                });
        patternedSpecs = Map.copyOf(patterns);
        log.debug(
                "Discovered {} endpoints declaring @ToolIO, {} dispatchable",
                specsByPath.size(),
                dispatchablePaths.size());
    }

    private static void registerDispatchable(Set<String> target, Endpoint endpoint) {
        if (!endpoint.httpMethods().contains("POST")) {
            return;
        }
        Set<String> consumes = endpoint.consumes();
        if ((!consumes.isEmpty()
                        && consumes.stream()
                                .map(MediaType::parseMediaType)
                                .noneMatch(type -> type.includes(MediaType.MULTIPART_FORM_DATA)))
                || endpoint.hasBodyParameter()) {
            return;
        }
        for (String pattern : extractPatterns(endpoint)) {
            String probe =
                    Arrays.stream(pattern.split("/", -1))
                            .map(segment -> hasPattern(segment) ? "path" : segment)
                            .collect(java.util.stream.Collectors.joining("/"));
            if (InternalApiClient.isDispatchable(probe)) {
                target.add(pattern);
            }
        }
    }

    private static void register(Map<String, ToolIOSpec> target, Endpoint endpoint) {
        ToolIO annotation = endpoint.method().getAnnotation(ToolIO.class);
        if (annotation == null) {
            return;
        }
        Method method = endpoint.method();
        ToolIOSpec spec =
                ToolIOSpec.from(
                        annotation, param -> ToolIOParameterDefaults.resolve(method, param));
        for (String pattern : extractPatterns(endpoint)) {
            target.put(pattern, spec);
        }
    }

    @Override
    public Optional<ToolIOSpec> find(String operationPath) {
        ToolIOSpec direct = specsByPath.get(operationPath);
        if (direct != null) return Optional.of(direct);
        return patternedSpecs.entrySet().stream()
                .filter(entry -> entry.getKey().matches(operationPath))
                .min(Map.Entry.comparingByKey(PathTemplate.SPECIFICITY_COMPARATOR))
                .map(Map.Entry::getValue);
    }

    @Override
    public boolean isKnown(String operationPath) {
        // Empty only before discovery has run (or in forSpecs); rejecting every step then would
        // block every save.
        return dispatchablePaths.isEmpty()
                || (!hasPattern(operationPath) && dispatchablePaths.contains(operationPath))
                || (InternalApiClient.isDispatchable(operationPath)
                        && dispatchablePatterns.stream()
                                .anyMatch(pattern -> pattern.matches(operationPath)));
    }

    @Override
    public boolean isMultiInput(String operationPath) {
        return find(operationPath).map(spec -> spec.arity().isMultiInput()).orElse(false);
    }

    @Override
    public List<String> getExtensionTypes(boolean output, String operationPath) {
        Optional<ToolIOSpec> spec = find(operationPath);
        if (spec.isEmpty()) {
            return null;
        }
        List<String> extensions =
                output
                        ? spec.get().resolveOutput().format().getExtensions()
                        : spec.get().acceptedExtensions();
        // Callers express "no restriction" as null.
        return extensions.isEmpty() ? null : extensions;
    }

    @Override
    public boolean shouldUnpackZipResponse(String operationPath) {
        // Multi-output zips purely as transport. A single-output ZIP is the deliverable
        // (extract-attachments) and stays packed.
        return find(operationPath)
                .map(spec -> spec.resolveOutput().arity().isMultiOutput())
                .orElse(false);
    }

    private static boolean hasPattern(String path) {
        return PathTemplate.hasPattern(path);
    }

    private static Set<String> extractPatterns(Endpoint endpoint) {
        return Set.of(endpoint.path());
    }
}
