package stirling.software.proprietary.security.saml2.sp;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.zip.Inflater;
import java.util.zip.InflaterOutputStream;

import javax.xml.XMLConstants;
import javax.xml.namespace.QName;

import org.opensaml.core.config.InitializationService;
import org.opensaml.core.criterion.EntityIdCriterion;
import org.opensaml.core.xml.XMLObject;
import org.opensaml.core.xml.config.XMLObjectProviderRegistrySupport;
import org.opensaml.core.xml.io.Unmarshaller;
import org.opensaml.core.xml.util.XMLObjectSupport;
import org.opensaml.saml.common.xml.SAMLConstants;
import org.opensaml.saml.criterion.ProtocolCriterion;
import org.opensaml.saml.metadata.criteria.role.impl.EvaluableProtocolRoleDescriptorCriterion;
import org.opensaml.saml.saml2.core.Issuer;
import org.opensaml.saml.security.impl.SAMLMetadataSignatureSigningParametersResolver;
import org.opensaml.saml.security.impl.SAMLSignatureProfileValidator;
import org.opensaml.security.credential.BasicCredential;
import org.opensaml.security.credential.Credential;
import org.opensaml.security.credential.CredentialSupport;
import org.opensaml.security.credential.UsageType;
import org.opensaml.security.credential.criteria.impl.EvaluableEntityIDCredentialCriterion;
import org.opensaml.security.credential.criteria.impl.EvaluableUsageCredentialCriterion;
import org.opensaml.security.credential.impl.CollectionCredentialResolver;
import org.opensaml.security.criteria.UsageCriterion;
import org.opensaml.security.x509.BasicX509Credential;
import org.opensaml.xmlsec.SignatureSigningParameters;
import org.opensaml.xmlsec.config.impl.DefaultSecurityConfigurationBootstrap;
import org.opensaml.xmlsec.criterion.SignatureSigningConfigurationCriterion;
import org.opensaml.xmlsec.impl.BasicSignatureSigningConfiguration;
import org.opensaml.xmlsec.keyinfo.NamedKeyInfoGeneratorManager;
import org.opensaml.xmlsec.keyinfo.impl.X509KeyInfoGeneratorFactory;
import org.opensaml.xmlsec.signature.SignableXMLObject;
import org.opensaml.xmlsec.signature.Signature;
import org.opensaml.xmlsec.signature.support.SignatureConstants;
import org.opensaml.xmlsec.signature.support.SignatureSupport;
import org.opensaml.xmlsec.signature.support.impl.ExplicitKeySignatureTrustEngine;
import org.w3c.dom.Document;
import org.w3c.dom.Element;

import net.shibboleth.shared.resolver.CriteriaSet;
import net.shibboleth.shared.xml.SerializeSupport;
import net.shibboleth.shared.xml.impl.BasicParserPool;

/** OpenSAML 5 plumbing matching Spring's OpenSaml5Template: parse, serialize, sign, verify. */
public final class OpenSamlSupport {

    private static volatile boolean initialized;

    private OpenSamlSupport() {}

    public static void initialize() {
        if (initialized) {
            return;
        }
        synchronized (OpenSamlSupport.class) {
            if (!initialized) {
                try {
                    InitializationService.initialize();
                    XMLObjectProviderRegistrySupport.setParserPool(hardenedParserPool());
                } catch (Exception e) {
                    throw new Saml2Exception("Failed to initialize OpenSAML", e);
                }
                initialized = true;
            }
        }
    }

    // Spring's OpenSamlInitializationService pool: no DOCTYPE, no external entities.
    private static BasicParserPool hardenedParserPool() throws Exception {
        BasicParserPool pool = new BasicParserPool();
        pool.setMaxPoolSize(50);
        Map<String, Boolean> features = new HashMap<>();
        features.put("http://apache.org/xml/features/disallow-doctype-decl", Boolean.TRUE);
        features.put(XMLConstants.FEATURE_SECURE_PROCESSING, Boolean.TRUE);
        features.put("http://xml.org/sax/features/external-general-entities", Boolean.FALSE);
        features.put(
                "http://apache.org/xml/features/validation/schema/normalized-value", Boolean.FALSE);
        features.put("http://xml.org/sax/features/external-parameter-entities", Boolean.FALSE);
        features.put("http://apache.org/xml/features/dom/defer-node-expansion", Boolean.FALSE);
        pool.setBuilderFeatures(features);
        pool.initialize();
        return pool;
    }

    @SuppressWarnings("unchecked")
    public static <T extends XMLObject> T build(QName name) {
        initialize();
        return (T)
                XMLObjectProviderRegistrySupport.getBuilderFactory()
                        .ensureBuilder(name)
                        .buildObject(name);
    }

    @SuppressWarnings("unchecked")
    public static <T extends XMLObject> T deserialize(String xml) {
        initialize();
        try {
            Document document =
                    XMLObjectProviderRegistrySupport.getParserPool()
                            .parse(new ByteArrayInputStream(xml.getBytes(StandardCharsets.UTF_8)));
            Element element = document.getDocumentElement();
            Unmarshaller unmarshaller =
                    XMLObjectProviderRegistrySupport.getUnmarshallerFactory()
                            .getUnmarshaller(element);
            if (unmarshaller == null) {
                throw new Saml2Exception("Unsupported element of type " + element.getTagName());
            }
            return (T) unmarshaller.unmarshall(element);
        } catch (Saml2Exception e) {
            throw e;
        } catch (Exception e) {
            throw new Saml2Exception("Failed to deserialize payload", e);
        }
    }

    public static String serialize(XMLObject object, boolean prettyPrint) {
        initialize();
        try {
            Element element = XMLObjectSupport.marshall(object);
            return prettyPrint
                    ? SerializeSupport.prettyPrintXML(element)
                    : SerializeSupport.nodeToString(element);
        } catch (Exception e) {
            throw new Saml2Exception(e);
        }
    }

    /** Enveloped XML signature, RSA-SHA256 / SHA-256 / exclusive C14N, with the certificate. */
    public static <O extends SignableXMLObject> O sign(
            O object, Collection<Saml2X509Credential> credentials, List<String> algorithms) {
        initialize();
        List<Credential> signing = new ArrayList<>();
        for (Saml2X509Credential c : credentials) {
            BasicCredential credential =
                    CredentialSupport.getSimpleCredential(c.getCertificate(), c.getPrivateKey());
            credential.setUsageType(UsageType.SIGNING);
            signing.add(credential);
        }
        BasicSignatureSigningConfiguration config = new BasicSignatureSigningConfiguration();
        config.setSigningCredentials(signing);
        config.setSignatureAlgorithms(
                algorithms == null || algorithms.isEmpty()
                        ? List.of(SignatureConstants.ALGO_ID_SIGNATURE_RSA_SHA256)
                        : algorithms);
        config.setSignatureReferenceDigestMethods(
                List.of(SignatureConstants.ALGO_ID_DIGEST_SHA256));
        config.setSignatureCanonicalizationAlgorithm(
                SignatureConstants.ALGO_ID_C14N_EXCL_OMIT_COMMENTS);
        NamedKeyInfoGeneratorManager keyInfo = new NamedKeyInfoGeneratorManager();
        keyInfo.setUseDefaultManager(true);
        X509KeyInfoGeneratorFactory x509 = new X509KeyInfoGeneratorFactory();
        x509.setEmitEntityCertificate(true);
        x509.setEmitEntityCertificateChain(true);
        keyInfo.getDefaultManager().registerFactory(x509);
        config.setKeyInfoGeneratorManager(keyInfo);
        try {
            SignatureSigningParameters parameters =
                    new SAMLMetadataSignatureSigningParametersResolver()
                            .resolveSingle(
                                    new CriteriaSet(
                                            new SignatureSigningConfigurationCriterion(config)));
            if (parameters == null) {
                throw new Saml2Exception("Failed to resolve any signing credential");
            }
            SignatureSupport.signObject(object, parameters);
            return object;
        } catch (Saml2Exception e) {
            throw e;
        } catch (Exception e) {
            throw new Saml2Exception(e);
        }
    }

    /** Spring's verification: profile check, then the IdP keys bound to the object's issuer. */
    public static List<Saml2Error> verify(
            String id,
            Issuer issuer,
            Signature signature,
            Collection<Saml2X509Credential> keys,
            String assertingPartyEntityId) {
        initialize();
        List<Saml2Error> errors = new ArrayList<>();
        if (id == null || issuer == null || issuer.getValue() == null || signature == null) {
            errors.add(
                    new Saml2Error(
                            Saml2ErrorCodes.INVALID_SIGNATURE,
                            "Invalid signature for object [" + id + "]: "));
            return errors;
        }
        Set<Credential> credentials = new HashSet<>();
        for (Saml2X509Credential key : keys) {
            BasicX509Credential credential = new BasicX509Credential(key.getCertificate());
            credential.setUsageType(UsageType.SIGNING);
            credential.setEntityId(assertingPartyEntityId);
            credentials.add(credential);
        }
        ExplicitKeySignatureTrustEngine engine =
                new ExplicitKeySignatureTrustEngine(
                        new CollectionCredentialResolver(credentials),
                        DefaultSecurityConfigurationBootstrap
                                .buildBasicInlineKeyInfoCredentialResolver());
        CriteriaSet criteria =
                new CriteriaSet(
                        new EvaluableEntityIDCredentialCriterion(
                                new EntityIdCriterion(issuer.getValue())),
                        new EvaluableProtocolRoleDescriptorCriterion(
                                new ProtocolCriterion(SAMLConstants.SAML20P_NS)),
                        new EvaluableUsageCredentialCriterion(
                                new UsageCriterion(UsageType.SIGNING)));
        try {
            new SAMLSignatureProfileValidator().validate(signature);
        } catch (Exception e) {
            errors.add(
                    new Saml2Error(
                            Saml2ErrorCodes.INVALID_SIGNATURE,
                            "Invalid signature for object [" + id + "]: "));
        }
        try {
            if (!engine.validate(signature, criteria)) {
                errors.add(
                        new Saml2Error(
                                Saml2ErrorCodes.INVALID_SIGNATURE,
                                "Invalid signature for object [" + id + "]"));
            }
        } catch (Exception e) {
            errors.add(
                    new Saml2Error(
                            Saml2ErrorCodes.INVALID_SIGNATURE,
                            "Invalid signature for object [" + id + "]: "));
        }
        return errors;
    }

    public static String samlEncode(byte[] bytes) {
        return Base64.getEncoder().encodeToString(bytes);
    }

    /**
     * Spring's decode: MIME base64 with its final-chunk check, inflated for the redirect binding.
     */
    public static String samlDecode(String encoded, boolean inflate) {
        if (encoded == null || !isAcceptableBase64(encoded)) {
            throw new IllegalArgumentException("Failed to decode SAMLResponse");
        }
        byte[] bytes = Base64.getMimeDecoder().decode(encoded);
        if (!inflate) {
            return new String(bytes, StandardCharsets.UTF_8);
        }
        try (ByteArrayOutputStream out = new ByteArrayOutputStream();
                InflaterOutputStream inflater = new InflaterOutputStream(out, new Inflater(true))) {
            inflater.write(bytes);
            inflater.finish();
            return out.toString(StandardCharsets.UTF_8);
        } catch (Exception e) {
            throw new IllegalArgumentException("Unable to inflate string", e);
        }
    }

    // Spring's Base64Checker: count alphabet chars, require zero unused bits in a partial chunk.
    private static boolean isAcceptableBase64(String s) {
        String alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        int goodChars = 0;
        int lastGoodCharVal = -1;
        for (int i = 0; i < s.length(); i++) {
            int val = alphabet.indexOf((char) (0xff & s.charAt(i)));
            if (val != -1) {
                lastGoodCharVal = val;
                goodChars++;
            }
        }
        return switch (goodChars % 4) {
            case 0 -> true;
            case 2 -> (lastGoodCharVal & 0b1111) == 0;
            case 3 -> (lastGoodCharVal & 0b11) == 0;
            default -> false;
        };
    }
}
