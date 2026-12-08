package stirling.software.proprietary.security.saml2.sp;

/** Spring's SAML 2.0 error codes, kept identical for the failure handlers and the UI. */
public final class Saml2ErrorCodes {

    public static final String UNKNOWN_RESPONSE_CLASS = "unknown_response_class";
    public static final String MALFORMED_RESPONSE_DATA = "malformed_response_data";
    public static final String INVALID_RESPONSE = "invalid_response";
    public static final String INVALID_DESTINATION = "invalid_destination";
    public static final String INVALID_ASSERTION = "invalid_assertion";
    public static final String INVALID_SIGNATURE = "invalid_signature";
    public static final String SUBJECT_NOT_FOUND = "subject_not_found";
    public static final String USERNAME_NOT_FOUND = "username_not_found";
    public static final String DECRYPTION_ERROR = "decryption_error";
    public static final String INVALID_ISSUER = "invalid_issuer";
    public static final String INTERNAL_VALIDATION_ERROR = "internal_validation_error";
    public static final String RELYING_PARTY_REGISTRATION_NOT_FOUND =
            "relying_party_registration_not_found";
    public static final String INVALID_IN_RESPONSE_TO = "invalid_in_response_to";

    private Saml2ErrorCodes() {}
}
