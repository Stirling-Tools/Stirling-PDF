package stirling.software.proprietary.security.saml2;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.StringWriter;
import java.math.BigInteger;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.Signature;
import java.security.cert.X509Certificate;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Base64;
import java.util.Date;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.Deflater;
import java.util.zip.DeflaterOutputStream;

import javax.xml.namespace.QName;

import org.bouncycastle.asn1.x500.X500Name;
import org.bouncycastle.cert.jcajce.JcaX509CertificateConverter;
import org.bouncycastle.cert.jcajce.JcaX509v3CertificateBuilder;
import org.bouncycastle.openssl.jcajce.JcaPEMWriter;
import org.bouncycastle.operator.jcajce.JcaContentSignerBuilder;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.opensaml.core.xml.XMLObject;
import org.opensaml.core.xml.config.XMLObjectProviderRegistrySupport;
import org.opensaml.core.xml.schema.XSString;
import org.opensaml.core.xml.util.XMLObjectSupport;
import org.opensaml.saml.saml2.core.Assertion;
import org.opensaml.saml.saml2.core.Attribute;
import org.opensaml.saml.saml2.core.AttributeStatement;
import org.opensaml.saml.saml2.core.AttributeValue;
import org.opensaml.saml.saml2.core.AuthnStatement;
import org.opensaml.saml.saml2.core.Issuer;
import org.opensaml.saml.saml2.core.LogoutRequest;
import org.opensaml.saml.saml2.core.LogoutResponse;
import org.opensaml.saml.saml2.core.NameID;
import org.opensaml.saml.saml2.core.NameIDType;
import org.opensaml.saml.saml2.core.Response;
import org.opensaml.saml.saml2.core.Status;
import org.opensaml.saml.saml2.core.StatusCode;
import org.opensaml.saml.saml2.core.Subject;
import org.opensaml.security.x509.BasicX509Credential;
import org.opensaml.xmlsec.SignatureSigningParameters;
import org.opensaml.xmlsec.signature.support.SignatureConstants;
import org.opensaml.xmlsec.signature.support.SignatureSupport;
import org.opensaml.xmlsec.signature.support.SignatureValidator;
import org.springframework.beans.factory.support.StaticListableBeanFactory;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.oauth2.client.registration.ClientRegistrationRepository;
import org.springframework.security.saml2.core.OpenSamlInitializationService;
import org.springframework.security.saml2.provider.service.authentication.OpenSaml5AuthenticationProvider.ResponseToken;
import org.springframework.security.saml2.provider.service.authentication.Saml2Authentication;
import org.springframework.security.saml2.provider.service.authentication.Saml2AuthenticationToken;
import org.springframework.security.saml2.provider.service.registration.RelyingPartyRegistrationRepository;
import org.springframework.security.saml2.provider.service.web.authentication.logout.Saml2LogoutRequestResolver;
import org.springframework.web.util.HtmlUtils;
import org.springframework.web.util.UriComponentsBuilder;

import net.shibboleth.shared.xml.SerializeSupport;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.proprietary.security.CustomLogoutSuccessHandler;
import stirling.software.proprietary.security.service.SsoLogoutService;
import stirling.software.proprietary.security.service.UserService;
import stirling.software.proprietary.service.AiUserDataService;

// Full SAML single logout on the real OpenSAML stack, no mocks around it: a broken classpath,
// wrong NameID, bad signature or lost RelayState fails here
class SamlLogoutIntegrationTest {

    private static final String IDP_ISSUER = "https://idp.example.com";
    private static final String IDP_SLO = "https://idp.example.com/slo";
    private static final String BACKEND = "https://pdf.example.com";

    @TempDir Path tempDir;

    private ApplicationProperties props;
    private X509Certificate spCert;
    private BasicX509Credential idpCredential;
    private Saml2Configuration config;
    private RelyingPartyRegistrationRepository registrations;
    private SamlLogoutRequestStore store;
    private SsoLogoutService ssoLogoutService;

    @BeforeEach
    void setUp() throws Exception {
        OpenSamlInitializationService.initialize();
        KeyPair spKeys = rsaKeyPair();
        spCert = selfSigned(spKeys, "CN=sp");
        KeyPair idpKeys = rsaKeyPair();
        X509Certificate idpCert = selfSigned(idpKeys, "CN=test-idp");
        idpCredential = new BasicX509Credential(idpCert, idpKeys.getPrivate());

        props = new ApplicationProperties();
        props.getSystem().setBackendUrl(BACKEND);
        ApplicationProperties.Security.SAML2 saml = props.getSecurity().getSaml2();
        saml.setEnabled(true);
        saml.setRegistrationId("stirling");
        saml.setIdpIssuer(IDP_ISSUER);
        saml.setIdpSingleLoginUrl("https://idp.example.com/sso");
        saml.setIdpSingleLogoutUrl(IDP_SLO);
        saml.setIdpCert(writePem(tempDir.resolve("idp.crt"), idpCert).toString());
        saml.setSpCert(writePem(tempDir.resolve("sp.crt"), spCert).toString());
        saml.setPrivateKey(writePem(tempDir.resolve("sp.key"), spKeys.getPrivate()).toString());
        rebuild();
    }

    private void rebuild() throws Exception {
        config = new Saml2Configuration(props);
        registrations = config.relyingPartyRegistrations();
        store = config.samlLogoutRequestStore();
        ssoLogoutService = ssoLogoutService(config.saml2LogoutRequestResolver(registrations));
    }

    @Test
    void logoutSendsSignedRequestAndAcceptsTheIdpsSignedResponse() throws Exception {
        MockHttpServletResponse logout = logout(new MockHttpServletRequest("POST", "/logout"));

        String sendUrl = logout.getRedirectedUrl();
        assertThat(sendUrl).startsWith(BACKEND + SsoLogoutService.SAML_LOGOUT_SEND_PATH);
        String relayState = queryParam(sendUrl, "RelayState");

        String html = send(relayState).getContentAsString();
        assertThat(html).contains("action=\"" + IDP_SLO + "\"");
        assertThat(formField(html, "RelayState")).isEqualTo(relayState);
        LogoutRequest logoutRequest = (LogoutRequest) decode(formField(html, "SAMLRequest"));
        assertThat(logoutRequest.getDestination()).isEqualTo(IDP_SLO);
        assertThat(logoutRequest.getIssuer().getValue())
                .isEqualTo(BACKEND + "/saml2/service-provider-metadata/stirling");
        // The IdP's opaque NameID, not the "alice" username attribute
        assertThat(logoutRequest.getNameID().getValue()).isEqualTo("idp-opaque-7f3a");
        assertThat(logoutRequest.getNameID().getFormat()).isEqualTo(NameIDType.PERSISTENT);
        assertThat(logoutRequest.getSessionIndexes())
                .extracting(index -> index.getValue())
                .containsExactly("session-1");
        SignatureValidator.validate(logoutRequest.getSignature(), new BasicX509Credential(spCert));

        MockHttpServletResponse idpReply =
                idpResponds(relayState, logoutRequest.getID(), BACKEND + "/logout/saml2/slo");
        assertThat(idpReply.getRedirectedUrl()).isEqualTo("http://localhost:80/login?logout=true");
        // One-time: replaying the same response is rejected
        assertThat(
                        idpResponds(
                                        relayState,
                                        logoutRequest.getID(),
                                        BACKEND + "/logout/saml2/slo")
                                .getStatus())
                .isEqualTo(400);
    }

    @Test
    void idpResponseByRedirectBindingIsAccepted() throws Exception {
        String relayState =
                queryParam(
                        logout(new MockHttpServletRequest("POST", "/logout")).getRedirectedUrl(),
                        "RelayState");
        LogoutRequest logoutRequest =
                (LogoutRequest)
                        decode(formField(send(relayState).getContentAsString(), "SAMLRequest"));

        MockHttpServletResponse reply =
                idpRespondsByRedirect(
                        relayState, logoutRequest.getID(), BACKEND + "/logout/saml2/slo");

        assertThat(reply.getRedirectedUrl()).isEqualTo("http://localhost:80/login?logout=true");
    }

    @Test
    void idpResponseWithWrongSignerIsRejected() throws Exception {
        String relayState =
                queryParam(
                        logout(new MockHttpServletRequest("POST", "/logout")).getRedirectedUrl(),
                        "RelayState");
        LogoutRequest logoutRequest =
                (LogoutRequest)
                        decode(formField(send(relayState).getContentAsString(), "SAMLRequest"));
        KeyPair attacker = rsaKeyPair();
        idpCredential =
                new BasicX509Credential(selfSigned(attacker, "CN=attacker"), attacker.getPrivate());

        MockHttpServletResponse reply =
                idpResponds(relayState, logoutRequest.getID(), BACKEND + "/logout/saml2/slo");

        assertThat(reply.getStatus()).isEqualTo(401);
    }

    @Test
    void apiLogoutBuildsTheSameIdpLogoutFromTheJwtClaim() throws Exception {
        Saml2Authentication authentication = loginThroughConverter();
        Map<String, Object> claim =
                SsoLogoutService.samlClaim(
                        (CustomSaml2AuthenticatedPrincipal) authentication.getPrincipal());

        String url =
                ssoLogoutService.idpLogoutUrl(new MockHttpServletRequest(), claim).orElseThrow();

        LogoutRequest logoutRequest =
                (LogoutRequest)
                        decode(
                                formField(
                                        send(queryParam(url, "RelayState")).getContentAsString(),
                                        "SAMLRequest"));
        assertThat(logoutRequest.getNameID().getValue()).isEqualTo("idp-opaque-7f3a");
    }

    @Test
    void missingSessionIndexIsNotSentAsTheStringNull() throws Exception {
        Saml2Authentication authentication = loginThroughConverter();
        Map<String, Object> claim =
                new java.util.HashMap<>(
                        SsoLogoutService.samlClaim(
                                (CustomSaml2AuthenticatedPrincipal) authentication.getPrincipal()));
        claim.put("sessionIndexes", java.util.Arrays.asList(null, "idx-1"));

        String url =
                ssoLogoutService.idpLogoutUrl(new MockHttpServletRequest(), claim).orElseThrow();

        LogoutRequest logoutRequest =
                (LogoutRequest)
                        decode(
                                formField(
                                        send(queryParam(url, "RelayState")).getContentAsString(),
                                        "SAMLRequest"));
        assertThat(logoutRequest.getSessionIndexes())
                .extracting(org.opensaml.saml.saml2.core.SessionIndex::getValue)
                .containsExactly("idx-1");
    }

    @Test
    void relayStateIsOpaqueAndLandingUsesSeparateFrontend() throws Exception {
        props.getSecurity().getSaml2().setRedirectBaseUrl("https://api.example.com");
        props.getSystem().setFrontendUrl("https://app.example.com");
        rebuild();
        String sendUrl = logout(new MockHttpServletRequest("POST", "/logout")).getRedirectedUrl();
        assertThat(sendUrl).startsWith("https://api.example.com/saml2/logout/send");
        String relayState = queryParam(sendUrl, "RelayState");
        assertThat(relayState).doesNotContain("/");
        LogoutRequest logoutRequest =
                (LogoutRequest)
                        decode(formField(send(relayState).getContentAsString(), "SAMLRequest"));

        MockHttpServletResponse reply =
                idpResponds(
                        relayState,
                        logoutRequest.getID(),
                        "https://api.example.com/logout/saml2/slo");

        assertThat(reply.getRedirectedUrl()).isEqualTo("https://app.example.com/login?logout=true");
    }

    @Test
    void expiredSendLinkJustLands() throws Exception {
        MockHttpServletResponse response = send("unknown-relay-state");

        assertThat(response.getRedirectedUrl()).isEqualTo("http://localhost:80/login?logout=true");
    }

    @Test
    void legacyLogoutResponseToLoginPageLands() throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest("POST", "/login");
        request.setParameter("SAMLResponse", "anything");
        MockHttpServletResponse response = new MockHttpServletResponse();
        MockFilterChain chain = new MockFilterChain();

        new LegacySamlLogoutResponseFilter(ssoLogoutService).doFilter(request, response, chain);

        assertThat(response.getStatus()).isEqualTo(303);
        assertThat(response.getHeader("Location"))
                .isEqualTo("http://localhost:80/login?logout=true");
        assertThat(chain.getRequest()).isNull();
    }

    @Test
    void logoutWithoutIdpSloUrlEndsLocalSessionOnly() throws Exception {
        props.getSecurity().getSaml2().setIdpSingleLogoutUrl(null);
        rebuild();

        MockHttpServletResponse response = logout(new MockHttpServletRequest("POST", "/logout"));

        assertThat(response.getRedirectedUrl()).isEqualTo("/login?logout=true");
    }

    @Test
    void logoutFallsBackWhenSamlClasspathIsBroken() throws Exception {
        Saml2LogoutRequestResolver broken = mock(Saml2LogoutRequestResolver.class);
        when(broken.resolve(org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.any()))
                .thenThrow(new NoClassDefFoundError("net/shibboleth/Missing"));
        ssoLogoutService = ssoLogoutService(broken);

        MockHttpServletResponse response = logout(new MockHttpServletRequest("POST", "/logout"));

        assertThat(response.getRedirectedUrl()).isEqualTo("/login?logout=true");
    }

    @Test
    void logoutFallsBackWhenSsoLogoutIsUnavailable() throws Exception {
        ssoLogoutService = null;

        MockHttpServletResponse response = logout(new MockHttpServletRequest("POST", "/logout"));

        assertThat(response.getRedirectedUrl()).isEqualTo("/login?logout=true");
    }

    @Test
    void refusedLoginKeepsTheErrorInsteadOfGoingToIdp() throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/logout");
        request.setParameter("maxUsersReached", "true");

        MockHttpServletResponse response = logout(request);

        assertThat(response.getRedirectedUrl()).isEqualTo("/login?errorOAuth=maxUsersReached");
    }

    private SsoLogoutService ssoLogoutService(Saml2LogoutRequestResolver resolver) {
        StaticListableBeanFactory beans = new StaticListableBeanFactory();
        beans.addBean("resolver", resolver);
        beans.addBean("store", store);
        return new SsoLogoutService(
                props,
                beans.getBeanProvider(Saml2LogoutRequestResolver.class),
                beans.getBeanProvider(SamlLogoutRequestStore.class),
                beans.getBeanProvider(ClientRegistrationRepository.class));
    }

    private MockHttpServletResponse logout(MockHttpServletRequest request) throws Exception {
        CustomLogoutSuccessHandler handler =
                new CustomLogoutSuccessHandler(
                        props.getSecurity(),
                        null,
                        mock(AiUserDataService.class),
                        props,
                        ssoLogoutService);
        MockHttpServletResponse response = new MockHttpServletResponse();
        handler.onLogoutSuccess(request, response, loginThroughConverter());
        return response;
    }

    private MockHttpServletResponse send(String relayState) throws Exception {
        MockHttpServletRequest request =
                new MockHttpServletRequest("GET", SsoLogoutService.SAML_LOGOUT_SEND_PATH);
        MockHttpServletResponse response = new MockHttpServletResponse();
        new SamlLogoutSendController(store, ssoLogoutService).send(relayState, request, response);
        return response;
    }

    // Plays the IdP over HTTP-Redirect: deflated message, signature over the query string
    private MockHttpServletResponse idpRespondsByRedirect(
            String relayState, String inResponseTo, String destination) throws Exception {
        LogoutResponse logoutResponse = logoutResponse(inResponseTo, destination);
        XMLObjectSupport.marshall(logoutResponse);
        byte[] xml =
                SerializeSupport.nodeToString(logoutResponse.getDOM())
                        .getBytes(StandardCharsets.UTF_8);
        ByteArrayOutputStream deflated = new ByteArrayOutputStream();
        try (DeflaterOutputStream out =
                new DeflaterOutputStream(deflated, new Deflater(Deflater.DEFLATED, true))) {
            out.write(xml);
        }
        String samlResponse = Base64.getEncoder().encodeToString(deflated.toByteArray());
        String sigAlg = SignatureConstants.ALGO_ID_SIGNATURE_RSA_SHA256;
        String query =
                "SAMLResponse="
                        + URLEncoder.encode(samlResponse, StandardCharsets.UTF_8)
                        + "&RelayState="
                        + URLEncoder.encode(relayState, StandardCharsets.UTF_8)
                        + "&SigAlg="
                        + URLEncoder.encode(sigAlg, StandardCharsets.UTF_8);
        Signature signer = Signature.getInstance("SHA256withRSA");
        signer.initSign(idpCredential.getPrivateKey());
        signer.update(query.getBytes(StandardCharsets.UTF_8));
        String signature = Base64.getEncoder().encodeToString(signer.sign());

        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/logout/saml2/slo");
        request.setQueryString(
                query + "&Signature=" + URLEncoder.encode(signature, StandardCharsets.UTF_8));
        request.setParameter("SAMLResponse", samlResponse);
        request.setParameter("RelayState", relayState);
        request.setParameter("SigAlg", sigAlg);
        request.setParameter("Signature", signature);
        MockHttpServletResponse response = new MockHttpServletResponse();
        Saml2Configuration.logoutResponseFilter(registrations, store, ssoLogoutService)
                .doFilter(request, response, new MockFilterChain());
        return response;
    }

    private static LogoutResponse logoutResponse(String inResponseTo, String destination) {
        Issuer issuer = build(Issuer.DEFAULT_ELEMENT_NAME);
        issuer.setValue(IDP_ISSUER);
        StatusCode statusCode = build(StatusCode.DEFAULT_ELEMENT_NAME);
        statusCode.setValue(StatusCode.SUCCESS);
        Status status = build(Status.DEFAULT_ELEMENT_NAME);
        status.setStatusCode(statusCode);
        LogoutResponse logoutResponse = build(LogoutResponse.DEFAULT_ELEMENT_NAME);
        logoutResponse.setID("LRS" + System.nanoTime());
        logoutResponse.setIssueInstant(Instant.now());
        logoutResponse.setInResponseTo(inResponseTo);
        logoutResponse.setDestination(destination);
        logoutResponse.setIssuer(issuer);
        logoutResponse.setStatus(status);
        return logoutResponse;
    }

    // Plays the IdP: POSTs a signed LogoutResponse back to the SP's SLO endpoint
    private MockHttpServletResponse idpResponds(
            String relayState, String inResponseTo, String destination) throws Exception {
        LogoutResponse logoutResponse = logoutResponse(inResponseTo, destination);
        SignatureSigningParameters signing = new SignatureSigningParameters();
        signing.setSigningCredential(idpCredential);
        signing.setSignatureAlgorithm(SignatureConstants.ALGO_ID_SIGNATURE_RSA_SHA256);
        signing.setSignatureReferenceDigestMethod(SignatureConstants.ALGO_ID_DIGEST_SHA256);
        signing.setSignatureCanonicalizationAlgorithm(
                SignatureConstants.ALGO_ID_C14N_EXCL_OMIT_COMMENTS);
        SignatureSupport.signObject(logoutResponse, signing);
        String xml = SerializeSupport.nodeToString(logoutResponse.getDOM());
        MockHttpServletRequest request = new MockHttpServletRequest("POST", "/logout/saml2/slo");
        request.setParameter(
                "SAMLResponse",
                Base64.getEncoder().encodeToString(xml.getBytes(StandardCharsets.UTF_8)));
        request.setParameter("RelayState", relayState);
        MockHttpServletResponse response = new MockHttpServletResponse();
        Saml2Configuration.logoutResponseFilter(registrations, store, ssoLogoutService)
                .doFilter(request, response, new MockFilterChain());
        return response;
    }

    // Builds the principal the way a real login does, from a marshalled SAML Response
    private Saml2Authentication loginThroughConverter() throws Exception {
        NameID nameId = build(NameID.DEFAULT_ELEMENT_NAME);
        nameId.setValue("idp-opaque-7f3a");
        nameId.setFormat(NameIDType.PERSISTENT);
        Subject subject = build(Subject.DEFAULT_ELEMENT_NAME);
        subject.setNameID(nameId);
        AuthnStatement authnStatement = build(AuthnStatement.DEFAULT_ELEMENT_NAME);
        authnStatement.setSessionIndex("session-1");
        XSString username =
                XMLObjectProviderRegistrySupport.getBuilderFactory()
                        .<XSString>ensureBuilder(XSString.TYPE_NAME)
                        .buildObject(AttributeValue.DEFAULT_ELEMENT_NAME, XSString.TYPE_NAME);
        username.setValue("alice");
        Attribute attribute = build(Attribute.DEFAULT_ELEMENT_NAME);
        attribute.setName("username");
        attribute.getAttributeValues().add(username);
        AttributeStatement attributes = build(AttributeStatement.DEFAULT_ELEMENT_NAME);
        attributes.getAttributes().add(attribute);
        Assertion assertion = build(Assertion.DEFAULT_ELEMENT_NAME);
        assertion.setSubject(subject);
        assertion.getAuthnStatements().add(authnStatement);
        assertion.getAttributeStatements().add(attributes);
        Response samlResponse = build(Response.DEFAULT_ELEMENT_NAME);
        samlResponse.getAssertions().add(assertion);
        XMLObjectSupport.marshall(samlResponse);

        ResponseToken token = mock(ResponseToken.class);
        when(token.getResponse()).thenReturn(samlResponse);
        when(token.getToken())
                .thenReturn(
                        new Saml2AuthenticationToken(
                                registrations.findByRegistrationId("stirling"), "response"));
        Saml2Authentication authentication =
                new CustomSaml2ResponseAuthenticationConverter(mock(UserService.class))
                        .convert(token);
        assertThat(authentication.getName()).isEqualTo("alice");
        return authentication;
    }

    @SuppressWarnings("unchecked")
    private static <T extends XMLObject> T build(QName name) {
        return (T)
                XMLObjectProviderRegistrySupport.getBuilderFactory()
                        .ensureBuilder(name)
                        .buildObject(name);
    }

    private static String queryParam(String url, String name) {
        return UriComponentsBuilder.fromUriString(url).build().getQueryParams().getFirst(name);
    }

    private static String formField(String html, String name) {
        Matcher matcher =
                Pattern.compile("name=\"" + name + "\"[^>]*value=\"([^\"]*)\"").matcher(html);
        assertThat(matcher.find()).as("form field %s in %s", name, html).isTrue();
        return HtmlUtils.htmlUnescape(matcher.group(1));
    }

    private static XMLObject decode(String samlMessage) throws Exception {
        return XMLObjectSupport.unmarshallFromInputStream(
                XMLObjectProviderRegistrySupport.getParserPool(),
                new ByteArrayInputStream(Base64.getDecoder().decode(samlMessage)));
    }

    private static KeyPair rsaKeyPair() throws Exception {
        KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
        generator.initialize(2048);
        return generator.generateKeyPair();
    }

    private static X509Certificate selfSigned(KeyPair keyPair, String dn) throws Exception {
        X500Name subject = new X500Name(dn);
        Instant now = Instant.now();
        JcaX509v3CertificateBuilder builder =
                new JcaX509v3CertificateBuilder(
                        subject,
                        BigInteger.valueOf(now.toEpochMilli()),
                        Date.from(now.minus(1, ChronoUnit.DAYS)),
                        Date.from(now.plus(365, ChronoUnit.DAYS)),
                        subject,
                        keyPair.getPublic());
        return new JcaX509CertificateConverter()
                .getCertificate(
                        builder.build(
                                new JcaContentSignerBuilder("SHA256withRSA")
                                        .build(keyPair.getPrivate())));
    }

    private static Path writePem(Path path, Object object) throws Exception {
        StringWriter writer = new StringWriter();
        try (JcaPEMWriter pem = new JcaPEMWriter(writer)) {
            pem.writeObject(object);
        }
        Files.writeString(path, writer.toString(), StandardCharsets.UTF_8);
        return path;
    }
}
