package stirling.software.proprietary.mcp.tools;

import java.util.LinkedHashSet;
import java.util.Set;

import stirling.software.common.web.mvc.MethodParameter;
import stirling.software.proprietary.mcp.catalog.FormParams;
import stirling.software.proprietary.mcp.catalog.OperationMeta;

import tools.jackson.databind.JsonNode;

/** Where an endpoint expects its files: the main upload's part name and any extra file fields. */
final class McpFileParameters {

    static final String DEFAULT_PART = "fileInput";

    private McpFileParameters() {}

    /** False for endpoints that build a file from parameters alone, e.g. url-to-pdf. */
    static boolean takesFile(OperationMeta meta) {
        if (meta.handlerMethod() == null) {
            return true;
        }
        for (MethodParameter p : meta.handlerMethod().getMethodParameters()) {
            if (FormParams.isFile(p.getGenericParameterType())
                    || hasFileField(p.getParameterType())) {
                return true;
            }
        }
        return false;
    }

    private static boolean hasFileField(Class<?> type) {
        if (type.isPrimitive() || type.getName().startsWith("java.")) {
            return false;
        }
        for (Class<?> c = type; c != null && c != Object.class; c = c.getSuperclass()) {
            for (java.lang.reflect.Field field : c.getDeclaredFields()) {
                if (FormParams.isFile(field.getGenericType())) {
                    return true;
                }
            }
        }
        return false;
    }

    /** The main upload's part name; most endpoints use fileInput, a few a plain form field. */
    static String inputPart(OperationMeta meta) {
        if (meta.handlerMethod() == null) {
            return DEFAULT_PART;
        }
        for (MethodParameter p : meta.handlerMethod().getMethodParameters()) {
            if (!FormParams.isFile(p.getGenericParameterType())) {
                continue;
            }
            String name = partName(p);
            if (name != null) {
                return name;
            }
        }
        return DEFAULT_PART;
    }

    private static String partName(MethodParameter p) {
        return FormParams.name(p.getParameter());
    }

    /** The list field that is the whole input when there is no fileInput, e.g. create-portfolio. */
    static String listInput(JsonNode paramSchema) {
        JsonNode properties = paramSchema == null ? null : paramSchema.get("properties");
        if (properties == null || properties.has(DEFAULT_PART)) {
            return null;
        }
        Set<String> fields = fileFields(paramSchema);
        if (fields.size() != 1) {
            return null;
        }
        String field = fields.iterator().next();
        return "array".equals(properties.path(field).path("type").asText()) ? field : null;
    }

    /** True for operations that take several documents, such as merge-pdfs. */
    static boolean acceptsManyFiles(JsonNode paramSchema) {
        JsonNode fileInput =
                paramSchema == null ? null : paramSchema.path("properties").path(DEFAULT_PART);
        return (fileInput != null && "array".equals(fileInput.path("type").asText()))
                || listInput(paramSchema) != null;
    }

    /** Parameters other than the main input that take files, e.g. overlayFiles or attachments. */
    static Set<String> fileFields(JsonNode paramSchema) {
        Set<String> fields = new LinkedHashSet<>();
        JsonNode properties = paramSchema == null ? null : paramSchema.get("properties");
        if (properties == null || !properties.isObject()) {
            return fields;
        }
        properties
                .properties()
                .forEach(
                        e -> {
                            JsonNode prop = e.getValue();
                            boolean file =
                                    "file-id".equals(prop.path("format").asText())
                                            || "file-id"
                                                    .equals(
                                                            prop.path("items")
                                                                    .path("format")
                                                                    .asText());
                            if (file && !DEFAULT_PART.equals(e.getKey())) {
                                fields.add(e.getKey());
                            }
                        });
        return fields;
    }
}
