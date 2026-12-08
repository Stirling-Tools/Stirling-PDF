package stirling.software.common.security;

import java.io.Serializable;

/** OAuth 2.0 error code with optional description and URI. */
public class OAuth2Error implements Serializable {

    private final String errorCode;
    private final String description;
    private final String uri;

    public OAuth2Error(String errorCode) {
        this(errorCode, null, null);
    }

    public OAuth2Error(String errorCode, String description, String uri) {
        this.errorCode = errorCode;
        this.description = description;
        this.uri = uri;
    }

    public String getErrorCode() {
        return errorCode;
    }

    public String getDescription() {
        return description;
    }

    public String getUri() {
        return uri;
    }

    @Override
    public String toString() {
        return "[" + errorCode + "] " + (description != null ? description : "");
    }
}
