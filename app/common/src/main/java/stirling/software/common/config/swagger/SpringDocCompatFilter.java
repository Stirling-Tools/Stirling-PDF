package stirling.software.common.config.swagger;

import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

import org.eclipse.microprofile.openapi.OASFilter;
import org.eclipse.microprofile.openapi.models.OpenAPI;
import org.eclipse.microprofile.openapi.models.Operation;
import org.eclipse.microprofile.openapi.models.tags.Tag;

import io.quarkus.smallrye.openapi.OpenApiFilter;

/**
 * Springdoc parity: drops hidden/inactive resources, kebab-case class tags ("folder-controller"),
 * per-document method-name operationIds with _1, _2 suffixes and named form-bean bodies.
 */
@OpenApiFilter(
        stages = OpenApiFilter.RunStage.RUNTIME_STARTUP,
        documentNames = {
            OpenApiFilter.DEFAULT_DOCUMENT_NAME,
            "file-processing",
            "management",
            "system"
        })
public class SpringDocCompatFilter implements OASFilter {

    // SmallRye's auto tag: the simple class name split into words
    private static final Pattern AUTO_TAG =
            Pattern.compile("^([A-Z][A-Za-z0-9]*)( [A-Z][A-Za-z0-9]*)* Controller$");

    @Override
    public void filterOpenAPI(OpenAPI openAPI) {
        if (openAPI.getPaths() == null) {
            return;
        }
        new HiddenApiFilter().filterOpenAPI(openAPI);
        Map<String, Method> methods = HiddenApiFilter.scan().methods();
        FormBodySchemas.apply(openAPI, methods);
        Map<String, Integer> seen = new HashMap<>();
        openAPI.getPaths()
                .getPathItems()
                .forEach(
                        (path, item) ->
                                item.getOperations()
                                        .forEach(
                                                (verb, op) -> {
                                                    renameTags(op);
                                                    dropAutoSecurityResponses(op);
                                                    Method javaMethod =
                                                            methods.get(verb.name() + " " + path);
                                                    String method =
                                                            javaMethod == null
                                                                    ? null
                                                                    : javaMethod.getName();
                                                    if (method != null) {
                                                        op.setOperationId(method);
                                                        if (autoSummary(method)
                                                                .equals(op.getSummary())) {
                                                            op.setSummary(null);
                                                        }
                                                    }
                                                    dedupeOperationId(op, seen);
                                                }));
        if (openAPI.getTags() != null) {
            for (Tag tag : openAPI.getTags()) {
                tag.setName(springTag(tag.getName()));
            }
        }
    }

    private static void renameTags(Operation op) {
        if (op.getTags() == null) {
            return;
        }
        List<String> tags = new ArrayList<>();
        op.getTags().forEach(t -> tags.add(springTag(t)));
        op.setTags(tags);
    }

    // Named documents ignore the auto-add-* switches, so undo SmallRye's additions here
    private static void dropAutoSecurityResponses(Operation op) {
        if (op.getResponses() == null) {
            return;
        }
        removeIf(op, "401", "Not Authorized");
        removeIf(op, "403", "Not Allowed");
    }

    private static void removeIf(Operation op, String code, String description) {
        var response = op.getResponses().getAPIResponse(code);
        if (response != null
                && description.equals(response.getDescription())
                && response.getContent() == null) {
            op.getResponses().removeAPIResponse(code);
        }
    }

    /** SmallRye's generated summary: "getFileMetadata" -> "Get File Metadata". */
    static String autoSummary(String method) {
        String words = method.replaceAll("([a-z0-9])([A-Z])", "$1 $2");
        return words.isEmpty()
                ? words
                : Character.toUpperCase(words.charAt(0)) + words.substring(1);
    }

    private static void dedupeOperationId(Operation op, Map<String, Integer> seen) {
        String id = op.getOperationId();
        if (id == null) {
            return;
        }
        int n = seen.merge(id, 1, Integer::sum) - 1;
        if (n > 0) {
            op.setOperationId(id + "_" + n);
        }
    }

    static String springTag(String tag) {
        if (tag == null || !AUTO_TAG.matcher(tag).matches()) {
            return tag;
        }
        return tag.toLowerCase(Locale.ROOT).replace(' ', '-');
    }
}
