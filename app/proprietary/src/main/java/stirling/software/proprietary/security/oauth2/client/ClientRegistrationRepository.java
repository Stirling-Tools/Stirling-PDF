package stirling.software.proprietary.security.oauth2.client;

/** Looks up an OAuth 2.0 client registration by id. */
@FunctionalInterface
public interface ClientRegistrationRepository {

    ClientRegistration findByRegistrationId(String registrationId);
}
