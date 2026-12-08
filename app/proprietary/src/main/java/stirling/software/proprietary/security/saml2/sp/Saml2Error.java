package stirling.software.proprietary.security.saml2.sp;

import java.io.Serializable;

/** A SAML 2.0 error code and description. */
public class Saml2Error implements Serializable {

    private final String errorCode;
    private final String description;

    public Saml2Error(String errorCode, String description) {
        if (errorCode == null || errorCode.isEmpty()) {
            throw new IllegalArgumentException("errorCode cannot be empty");
        }
        this.errorCode = errorCode;
        this.description = description;
    }

    public static Saml2Error invalidResponse(String description) {
        return new Saml2Error(Saml2ErrorCodes.INVALID_RESPONSE, description);
    }

    public static Saml2Error malformedResponseData(String description) {
        return new Saml2Error(Saml2ErrorCodes.MALFORMED_RESPONSE_DATA, description);
    }

    public static Saml2Error decryptionError(String description) {
        return new Saml2Error(Saml2ErrorCodes.DECRYPTION_ERROR, description);
    }

    public static Saml2Error internalValidationError(String description) {
        return new Saml2Error(Saml2ErrorCodes.INTERNAL_VALIDATION_ERROR, description);
    }

    public static Saml2Error subjectNotFound(String description) {
        return new Saml2Error(Saml2ErrorCodes.SUBJECT_NOT_FOUND, description);
    }

    public String getErrorCode() {
        return errorCode;
    }

    public String getDescription() {
        return description;
    }

    @Override
    public String toString() {
        return "[" + errorCode + "] " + (description != null ? description : "");
    }
}
