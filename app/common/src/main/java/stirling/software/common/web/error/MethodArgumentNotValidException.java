package stirling.software.common.web.error;

import java.util.ArrayList;
import java.util.List;

import jakarta.validation.ConstraintViolation;
import jakarta.validation.ConstraintViolationException;
import jakarta.validation.ElementKind;
import jakarta.validation.Path;

/** Bean validation failures on request input, with Spring's field-error view. */
public class MethodArgumentNotValidException extends RuntimeException {

    public record FieldError(String field, String defaultMessage) {
        public String getField() {
            return field;
        }

        public String getDefaultMessage() {
            return defaultMessage;
        }
    }

    /** Spring's BindingResult subset the handlers read. */
    public record BindingResult(List<FieldError> fieldErrors) {
        public List<FieldError> getFieldErrors() {
            return fieldErrors;
        }

        public int getErrorCount() {
            return fieldErrors.size();
        }
    }

    private final BindingResult bindingResult;

    public MethodArgumentNotValidException(List<FieldError> errors) {
        super("Validation failed with " + errors.size() + " error(s)");
        this.bindingResult = new BindingResult(List.copyOf(errors));
    }

    public static MethodArgumentNotValidException of(ConstraintViolationException e) {
        List<FieldError> errors = new ArrayList<>();
        if (e.getConstraintViolations() != null) {
            for (ConstraintViolation<?> v : e.getConstraintViolations()) {
                errors.add(new FieldError(field(v.getPropertyPath()), v.getMessage()));
            }
        }
        return new MethodArgumentNotValidException(errors);
    }

    // Drops the method and parameter nodes, so "convert.request.fileInput" reads "fileInput"
    public static String field(Path path) {
        List<String> names = new ArrayList<>();
        String parameter = null;
        for (Path.Node node : path) {
            if (node.getKind() == ElementKind.METHOD) {
                continue;
            }
            if (node.getKind() == ElementKind.PARAMETER) {
                parameter = node.getName();
                continue;
            }
            if (node.getName() != null) {
                names.add(
                        node.getName()
                                + (node.getIndex() != null ? "[" + node.getIndex() + "]" : ""));
            }
        }
        if (names.isEmpty()) {
            return parameter != null ? parameter : path.toString();
        }
        return String.join(".", names);
    }

    public BindingResult getBindingResult() {
        return bindingResult;
    }
}
