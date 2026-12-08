package stirling.software.common.web.error;

/** No static resource for the path. */
public class NoResourceFoundException extends RuntimeException {

    private final String resourcePath;

    public NoResourceFoundException(String httpMethod, String resourcePath) {
        super("No static resource " + resourcePath + ".");
        this.resourcePath = resourcePath;
    }

    public String getResourcePath() {
        return resourcePath;
    }
}
