package stirling.software.common.web.error;

/** A required request parameter was absent (Spring's exception of the same name). */
public class MissingServletRequestParameterException extends RuntimeException {

    private final String parameterName;
    private final String parameterType;

    public MissingServletRequestParameterException(String parameterName, String parameterType) {
        super(
                "Required request parameter '"
                        + parameterName
                        + "' for method parameter type "
                        + parameterType
                        + " is not present");
        this.parameterName = parameterName;
        this.parameterType = parameterType;
    }

    public String getParameterName() {
        return parameterName;
    }

    public String getParameterType() {
        return parameterType;
    }
}
