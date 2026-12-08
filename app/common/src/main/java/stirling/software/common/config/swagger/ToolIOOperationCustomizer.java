package stirling.software.common.config.swagger;

import java.lang.reflect.Method;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

import javax.imageio.ImageIO;

import org.eclipse.microprofile.openapi.OASFilter;
import org.eclipse.microprofile.openapi.models.OpenAPI;
import org.eclipse.microprofile.openapi.models.Operation;
import org.eclipse.microprofile.openapi.models.PathItem;

import io.quarkus.arc.Arc;
import io.quarkus.smallrye.openapi.OpenApiFilter;

import stirling.software.common.model.tool.ToolArity;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.model.tool.ToolIOCase;
import stirling.software.common.model.tool.ToolIOWhen;
import stirling.software.common.service.ToolIOParameterDefaults;
import stirling.software.common.web.EndpointRegistry;
import stirling.software.common.web.EndpointRegistry.Endpoint;

/**
 * Publishes each {@link ToolIO} into the spec as {@code x-stirling-io}, which is how the frontend
 * and the AI engine get it.
 *
 * <p>Also appends the {@code Input:/Output:/Type:} line the docs used to carry by hand, so the
 * published text is unchanged without anyone maintaining it.
 */
@OpenApiFilter(stages = OpenApiFilter.RunStage.RUNTIME_STARTUP)
public class ToolIOOperationCustomizer implements OASFilter {

    public static final String EXTENSION_NAME = "x-stirling-io";
    public static final String VOCABULARY_EXTENSION_NAME = "x-stirling-io-vocabulary";

    // Published separately from the declarations: generators need the full vocabulary for their
    // enums, and deriving it from what is present would shrink it when an endpoint is disabled.
    @Override
    public void filterOpenAPI(OpenAPI openApi) {
        addVocabulary(openApi);
        if (openApi.getPaths() == null || openApi.getPaths().getPathItems() == null) {
            return;
        }
        Map<String, Endpoint> byKey = new LinkedHashMap<>();
        for (Endpoint endpoint :
                Arc.container().instance(EndpointRegistry.class).get().getEndpoints()) {
            for (String verb : endpoint.httpMethods()) {
                byKey.putIfAbsent(verb + " " + stripRegex(endpoint.path()), endpoint);
            }
        }
        openApi.getPaths()
                .getPathItems()
                .forEach(
                        (path, item) -> {
                            Map<PathItem.HttpMethod, Operation> operations = item.getOperations();
                            if (operations == null) {
                                return;
                            }
                            operations.forEach(
                                    (verb, operation) -> {
                                        Endpoint endpoint = byKey.get(verb.name() + " " + path);
                                        if (endpoint != null) {
                                            customize(operation, endpoint.method());
                                        }
                                    });
                        });
    }

    /** {@code /a/{id: .+}} as SmallRye prints it, {@code /a/{id}}. */
    static String stripRegex(String path) {
        return path.replaceAll("\\{\\s*([A-Za-z0-9_.-]+)\\s*:[^}]*}", "{$1}");
    }

    public void addVocabulary(OpenAPI openApi) {
        Map<String, Object> vocabulary = new LinkedHashMap<>();
        vocabulary.put("formats", names(ToolFormat.values()));
        Map<String, List<String>> extensions = new LinkedHashMap<>();
        for (ToolFormat format : ToolFormat.values()) {
            extensions.put(format.name(), format.getExtensions());
        }
        vocabulary.put("extensions", extensions);
        vocabulary.put("arities", names(ToolArity.values()));
        openApi.addExtension(VOCABULARY_EXTENSION_NAME, vocabulary);
    }

    public Operation customize(Operation operation, Method handler) {
        ToolIO declaration = handler.getAnnotation(ToolIO.class);
        if (declaration == null) {
            return operation;
        }
        operation.addExtension(EXTENSION_NAME, toExtension(declaration, handler));
        operation.setDescription(appendSummaryLine(operation.getDescription(), declaration));
        return operation;
    }

    private static Map<String, Object> toExtension(ToolIO declaration, Method handler) {
        Map<String, Object> extension = new LinkedHashMap<>();
        extension.put("accepts", names(declaration.accepts()));
        extension.put("produces", declaration.produces().name());
        extension.put("arity", declaration.arity().name());
        if (declaration.imageIOInput()) {
            extension.put(
                    "inputExtensions",
                    Arrays.stream(ImageIO.getReaderFileSuffixes())
                            .map(suffix -> suffix.toLowerCase(Locale.ROOT))
                            // The raw reader requires dimensions supplied out of band, not an
                            // uploaded file.
                            .filter(suffix -> !suffix.equals("raw"))
                            .distinct()
                            .sorted()
                            .toList());
        } else if (declaration.inputExtensions().length > 0) {
            extension.put("inputExtensions", List.of(declaration.inputExtensions()));
        }
        if (declaration.cases().length > 0) {
            extension.put("cases", cases(declaration, handler));
        }
        return extension;
    }

    private static List<Map<String, Object>> cases(ToolIO declaration, Method handler) {
        return Arrays.stream(declaration.cases()).map(rule -> toCase(rule, handler)).toList();
    }

    private static Map<String, Object> toCase(ToolIOCase rule, Method handler) {
        Map<String, Object> entry = new LinkedHashMap<>();
        entry.put("when", Arrays.stream(rule.when()).map(c -> toCondition(c, handler)).toList());
        entry.put("produces", rule.produces().name());
        entry.put("arity", rule.arity().name());
        return entry;
    }

    private static Map<String, Object> toCondition(ToolIOWhen condition, Method handler) {
        Map<String, Object> entry = new LinkedHashMap<>();
        entry.put("param", condition.param());
        entry.put("matches", List.of(condition.matches()));
        // The default the endpoint uses when this parameter is absent, so a step that never sends
        // it still resolves. Omitted when the parameter is required with none.
        ToolIOParameterDefaults.resolve(handler, condition.param())
                .ifPresent(value -> entry.put("default", value));
        return entry;
    }

    private static List<String> names(Enum<?>[] values) {
        return Arrays.stream(values).map(Enum::name).toList();
    }

    private static String appendSummaryLine(String description, ToolIO declaration) {
        String summary =
                "Input:"
                        + String.join("/", names(declaration.accepts()))
                        + " Output:"
                        + declaration.produces().name()
                        + " Type:"
                        + declaration.arity().name();
        return description == null || description.isBlank()
                ? summary
                : description.trim() + " " + summary;
    }
}
