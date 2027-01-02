package stirling.software.proprietary.security.saml2;

import java.util.List;

import org.opensaml.core.xml.config.XMLObjectProviderRegistrySupport;
import org.opensaml.saml.common.SAMLObjectBuilder;
import org.opensaml.saml.saml2.core.LogoutRequest;
import org.opensaml.saml.saml2.core.SessionIndex;
import org.springframework.security.core.Authentication;
import org.springframework.security.saml2.provider.service.authentication.logout.Saml2LogoutRequest;
import org.springframework.security.saml2.provider.service.registration.RelyingPartyRegistrationRepository;
import org.springframework.security.saml2.provider.service.web.authentication.logout.OpenSaml5LogoutRequestResolver;
import org.springframework.security.saml2.provider.service.web.authentication.logout.Saml2LogoutRequestResolver;

import jakarta.servlet.http.HttpServletRequest;

// Signed SAML LogoutRequests via Spring's OpenSAML 5 resolver; Spring can't read our custom
// principal, so registration id, NameID and session indexes are filled in here.
public final class StirlingSaml2LogoutRequestResolver implements Saml2LogoutRequestResolver {

    private final OpenSaml5LogoutRequestResolver delegate;

    public StirlingSaml2LogoutRequestResolver(
            RelyingPartyRegistrationRepository registrations, String registrationId) {
        this.delegate =
                new OpenSaml5LogoutRequestResolver(
                        (request, id) ->
                                registrations.findByRegistrationId(
                                        id != null ? id : registrationId));
        // Default RelayState is a random UUID, which keys SamlLogoutRequestStore
        this.delegate.setParametersConsumer(
                parameters ->
                        applyPrincipal(
                                parameters.getAuthentication(), parameters.getLogoutRequest()));
    }

    @Override
    public Saml2LogoutRequest resolve(HttpServletRequest request, Authentication authentication) {
        return delegate.resolve(request, authentication);
    }

    private static void applyPrincipal(Authentication authentication, LogoutRequest logoutRequest) {
        if (!(authentication.getPrincipal()
                instanceof CustomSaml2AuthenticatedPrincipal principal)) {
            return;
        }
        // IdPs match the session on the assertion's NameID; older sessions only have the username
        String subjectNameId = principal.subjectNameId();
        if (subjectNameId != null && !subjectNameId.isBlank()) {
            logoutRequest.getNameID().setValue(subjectNameId);
            logoutRequest.getNameID().setFormat(principal.subjectNameIdFormat());
        } else if (principal.nameId() != null && !principal.nameId().isBlank()) {
            logoutRequest.getNameID().setValue(principal.nameId());
        }
        List<String> sessionIndexes = principal.sessionIndexes();
        if (logoutRequest.getSessionIndexes().isEmpty() && sessionIndexes != null) {
            @SuppressWarnings("unchecked")
            SAMLObjectBuilder<SessionIndex> builder =
                    (SAMLObjectBuilder<SessionIndex>)
                            XMLObjectProviderRegistrySupport.getBuilderFactory()
                                    .<SessionIndex>ensureBuilder(SessionIndex.DEFAULT_ELEMENT_NAME);
            for (String index : sessionIndexes) {
                if (index == null || index.isBlank()) {
                    continue;
                }
                SessionIndex sessionIndex = builder.buildObject();
                sessionIndex.setValue(index);
                logoutRequest.getSessionIndexes().add(sessionIndex);
            }
        }
    }
}
