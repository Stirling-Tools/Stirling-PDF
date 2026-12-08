package stirling.software.proprietary.security.saml2.sp;

import java.io.IOException;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.cert.CertificateEncodingException;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.opensaml.core.xml.XMLObject;
import org.opensaml.saml.common.xml.SAMLConstants;
import org.opensaml.saml.saml2.metadata.AssertionConsumerService;
import org.opensaml.saml.saml2.metadata.EntitiesDescriptor;
import org.opensaml.saml.saml2.metadata.EntityDescriptor;
import org.opensaml.saml.saml2.metadata.KeyDescriptor;
import org.opensaml.saml.saml2.metadata.NameIDFormat;
import org.opensaml.saml.saml2.metadata.SPSSODescriptor;
import org.opensaml.saml.saml2.metadata.SingleLogoutService;
import org.opensaml.security.credential.UsageType;
import org.opensaml.xmlsec.signature.KeyInfo;
import org.opensaml.xmlsec.signature.X509Certificate;
import org.opensaml.xmlsec.signature.X509Data;

import jakarta.servlet.Filter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletRequest;
import jakarta.servlet.ServletResponse;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

/** Spring's Saml2MetadataFilter: unsigned, pretty-printed SP metadata for each registration. */
public class Saml2MetadataFilter implements Filter {

    private static final String SP_METADATA_PREFIX = "/saml2/service-provider-metadata/";
    private static final String METADATA_PREFIX = "/saml2/metadata/";
    private static final String METADATA_PATH = "/saml2/metadata";

    private final RelyingPartyRegistrationRepository registrations;

    public Saml2MetadataFilter(RelyingPartyRegistrationRepository registrations) {
        this.registrations = registrations;
        OpenSamlSupport.initialize();
    }

    @Override
    public void doFilter(ServletRequest req, ServletResponse res, FilterChain chain)
            throws IOException, ServletException {
        HttpServletRequest request = (HttpServletRequest) req;
        HttpServletResponse response = (HttpServletResponse) res;
        String registrationId =
                RelyingPartyRegistrationResolver.pathVariable(request, SP_METADATA_PREFIX);
        if (registrationId == null) {
            registrationId =
                    RelyingPartyRegistrationResolver.pathVariable(request, METADATA_PREFIX);
        }
        boolean listAll = registrationId == null && METADATA_PATH.equals(path(request));
        if (registrationId == null && !listAll) {
            chain.doFilter(request, response);
            return;
        }
        List<RelyingPartyRegistration> selected = new ArrayList<>();
        if (registrationId != null) {
            RelyingPartyRegistration registration =
                    registrations.findByRegistrationId(registrationId);
            if (registration == null) {
                response.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
                return;
            }
            selected.add(registration);
        } else if (registrations instanceof Iterable<?> iterable) {
            for (Object registration : iterable) {
                selected.add((RelyingPartyRegistration) registration);
            }
        } else {
            chain.doFilter(request, response);
            return;
        }
        Map<String, RelyingPartyRegistration> resolved = new LinkedHashMap<>();
        for (RelyingPartyRegistration registration : selected) {
            RelyingPartyRegistration r =
                    RelyingPartyRegistrationResolver.resolvePlaceholders(request, registration);
            resolved.putIfAbsent(r.getEntityId(), r);
        }
        String metadata = metadata(resolved.values());
        String value =
                resolved.size() == 1
                        ? resolved.values().iterator().next().getRegistrationId()
                        : UUID.randomUUID().toString();
        String fileName =
                URLEncoder.encode("saml-" + value + "-metadata.xml", StandardCharsets.UTF_8);
        response.setContentType("application/samlmetadata+xml");
        response.setHeader(
                "Content-Disposition",
                String.format(
                        "attachment; filename=\"%s\"; filename*=UTF-8''%s",
                        fileName, URLEncoder.encode(fileName, StandardCharsets.UTF_8)));
        response.setContentLength(metadata.getBytes(StandardCharsets.UTF_8).length);
        response.setCharacterEncoding(StandardCharsets.UTF_8.name());
        response.getWriter().write(metadata);
    }

    static String metadata(Collection<RelyingPartyRegistration> registrations) {
        List<EntityDescriptor> descriptors = new ArrayList<>();
        for (RelyingPartyRegistration registration : registrations) {
            descriptors.add(entityDescriptor(registration));
        }
        XMLObject root;
        if (descriptors.size() == 1) {
            root = descriptors.getFirst();
        } else {
            EntitiesDescriptor entities =
                    OpenSamlSupport.build(EntitiesDescriptor.DEFAULT_ELEMENT_NAME);
            entities.getEntityDescriptors().addAll(descriptors);
            root = entities;
        }
        return OpenSamlSupport.serialize(root, true);
    }

    private static EntityDescriptor entityDescriptor(RelyingPartyRegistration registration) {
        EntityDescriptor entity = OpenSamlSupport.build(EntityDescriptor.DEFAULT_ELEMENT_NAME);
        entity.setEntityID(registration.getEntityId());
        SPSSODescriptor sp = OpenSamlSupport.build(SPSSODescriptor.DEFAULT_ELEMENT_NAME);
        sp.addSupportedProtocol(SAMLConstants.SAML20P_NS);
        for (Saml2X509Credential credential : registration.getSigningX509Credentials()) {
            sp.getKeyDescriptors().add(keyDescriptor(UsageType.SIGNING, credential));
        }
        for (Saml2X509Credential credential : registration.getDecryptionX509Credentials()) {
            sp.getKeyDescriptors().add(keyDescriptor(UsageType.ENCRYPTION, credential));
        }
        AssertionConsumerService acs =
                OpenSamlSupport.build(AssertionConsumerService.DEFAULT_ELEMENT_NAME);
        acs.setLocation(registration.getAssertionConsumerServiceLocation());
        acs.setBinding(registration.getAssertionConsumerServiceBinding().getUrn());
        acs.setIndex(1);
        sp.getAssertionConsumerServices().add(acs);
        if (registration.getSingleLogoutServiceLocation() != null) {
            for (Saml2MessageBinding binding : registration.getSingleLogoutServiceBindings()) {
                SingleLogoutService slo =
                        OpenSamlSupport.build(SingleLogoutService.DEFAULT_ELEMENT_NAME);
                slo.setLocation(registration.getSingleLogoutServiceLocation());
                slo.setResponseLocation(registration.getSingleLogoutServiceResponseLocation());
                slo.setBinding(binding.getUrn());
                sp.getSingleLogoutServices().add(slo);
            }
        }
        if (registration.getNameIdFormat() != null) {
            NameIDFormat format = OpenSamlSupport.build(NameIDFormat.DEFAULT_ELEMENT_NAME);
            format.setURI(registration.getNameIdFormat());
            sp.getNameIDFormats().add(format);
        }
        entity.getRoleDescriptors(SPSSODescriptor.DEFAULT_ELEMENT_NAME).add(sp);
        return entity;
    }

    private static KeyDescriptor keyDescriptor(UsageType use, Saml2X509Credential credential) {
        KeyDescriptor descriptor = OpenSamlSupport.build(KeyDescriptor.DEFAULT_ELEMENT_NAME);
        KeyInfo keyInfo = OpenSamlSupport.build(KeyInfo.DEFAULT_ELEMENT_NAME);
        X509Certificate certificate = OpenSamlSupport.build(X509Certificate.DEFAULT_ELEMENT_NAME);
        X509Data data = OpenSamlSupport.build(X509Data.DEFAULT_ELEMENT_NAME);
        try {
            certificate.setValue(
                    Base64.getEncoder().encodeToString(credential.getCertificate().getEncoded()));
        } catch (CertificateEncodingException e) {
            throw new Saml2Exception("Cannot encode certificate " + credential.getCertificate());
        }
        data.getX509Certificates().add(certificate);
        keyInfo.getX509Datas().add(data);
        descriptor.setUse(use);
        descriptor.setKeyInfo(keyInfo);
        return descriptor;
    }

    private static String path(HttpServletRequest request) {
        String path = request.getRequestURI();
        String context = request.getContextPath();
        return context != null && !context.isEmpty() && path.startsWith(context)
                ? path.substring(context.length())
                : path;
    }
}
