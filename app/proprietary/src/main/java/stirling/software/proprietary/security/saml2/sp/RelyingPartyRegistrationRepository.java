package stirling.software.proprietary.security.saml2.sp;

/** Looks up a relying party registration by id. */
@FunctionalInterface
public interface RelyingPartyRegistrationRepository {

    RelyingPartyRegistration findByRegistrationId(String registrationId);

    /** The single registration trusting this IdP entity id, if exactly one does. */
    default RelyingPartyRegistration findUniqueByAssertingPartyEntityId(String entityId) {
        return null;
    }
}
