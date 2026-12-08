package stirling.software.proprietary.security.saml2.sp;

import java.time.Duration;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import javax.xml.namespace.QName;

import org.opensaml.saml.common.assertion.AssertionValidationException;
import org.opensaml.saml.common.assertion.ValidationContext;
import org.opensaml.saml.common.assertion.ValidationResult;
import org.opensaml.saml.saml2.assertion.ConditionValidator;
import org.opensaml.saml.saml2.assertion.SAML20AssertionValidator;
import org.opensaml.saml.saml2.assertion.SAML2AssertionValidationParameters;
import org.opensaml.saml.saml2.assertion.StatementValidator;
import org.opensaml.saml.saml2.assertion.SubjectConfirmationValidator;
import org.opensaml.saml.saml2.assertion.impl.AudienceRestrictionConditionValidator;
import org.opensaml.saml.saml2.assertion.impl.BearerSubjectConfirmationValidator;
import org.opensaml.saml.saml2.assertion.impl.DelegationRestrictionConditionValidator;
import org.opensaml.saml.saml2.assertion.impl.ProxyRestrictionConditionValidator;
import org.opensaml.saml.saml2.core.Assertion;
import org.opensaml.saml.saml2.core.AttributeStatement;
import org.opensaml.saml.saml2.core.Condition;
import org.opensaml.saml.saml2.core.OneTimeUse;
import org.opensaml.saml.saml2.core.Response;
import org.opensaml.saml.saml2.core.Status;
import org.opensaml.saml.saml2.core.StatusCode;
import org.opensaml.saml.saml2.core.SubjectConfirmation;
import org.opensaml.saml.saml2.core.SubjectConfirmationData;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.security.AbstractAuthenticationToken;
import stirling.software.common.security.Authentication;
import stirling.software.common.security.AuthenticationException;
import stirling.software.common.security.AuthenticationProvider;
import stirling.software.common.util.Converter;

/** Spring's OpenSaml5AuthenticationProvider with its default response and assertion checks. */
@Slf4j
public class OpenSaml5AuthenticationProvider implements AuthenticationProvider {

    private static final Set<String> INCLUDE_CHILD_STATUS_CODES =
            Set.of(StatusCode.REQUESTER, StatusCode.RESPONDER, StatusCode.VERSION_MISMATCH);

    private static final SAML20AssertionValidator ASSERTION_VALIDATOR = assertionValidator();

    private Converter<ResponseToken, ? extends AbstractAuthenticationToken>
            responseAuthenticationConverter = OpenSaml5AuthenticationProvider::defaultConverter;

    public OpenSaml5AuthenticationProvider() {
        OpenSamlSupport.initialize();
    }

    public void setResponseAuthenticationConverter(
            Converter<ResponseToken, ? extends AbstractAuthenticationToken> converter) {
        this.responseAuthenticationConverter = converter;
    }

    @Override
    public Authentication authenticate(Authentication authentication)
            throws AuthenticationException {
        try {
            Saml2AuthenticationToken token = (Saml2AuthenticationToken) authentication;
            Response response = parse(token.getSaml2Response());
            process(token, response);
            AbstractAuthenticationToken result =
                    responseAuthenticationConverter.convert(new ResponseToken(response, token));
            if (result != null) {
                result.setDetails(authentication.getDetails());
            }
            return result;
        } catch (Saml2AuthenticationException e) {
            throw e;
        } catch (Exception e) {
            throw new Saml2AuthenticationException(
                    Saml2Error.internalValidationError(e.getMessage()), e);
        }
    }

    @Override
    public boolean supports(Class<?> authentication) {
        return Saml2AuthenticationToken.class.isAssignableFrom(authentication);
    }

    private static Response parse(String xml) {
        try {
            return OpenSamlSupport.deserialize(xml);
        } catch (Exception e) {
            throw new Saml2AuthenticationException(
                    Saml2Error.malformedResponseData(e.getMessage()), e);
        }
    }

    private void process(Saml2AuthenticationToken token, Response response) {
        RelyingPartyRegistration registration = token.getRelyingPartyRegistration();
        RelyingPartyRegistration.AssertingPartyMetadata ap =
                registration.getAssertingPartyMetadata();
        boolean responseSigned = response.isSigned();
        if (responseSigned) {
            List<Saml2Error> signatureErrors =
                    OpenSamlSupport.verify(
                            response.getID(),
                            response.getIssuer(),
                            response.getSignature(),
                            ap.getVerificationX509Credentials(),
                            ap.getEntityId());
            report(response, signatureErrors);
        }
        List<Saml2Error> errors = new ArrayList<>();
        if (responseSigned) {
            // No decryption keys are configured, so any encrypted assertion cannot be read.
            if (!response.getEncryptedAssertions().isEmpty()) {
                throw new Saml2AuthenticationException(
                        Saml2Error.decryptionError("No valid decryption credentials found"));
            }
        } else if (!response.getEncryptedAssertions().isEmpty()) {
            errors.add(
                    new Saml2Error(
                            Saml2ErrorCodes.INVALID_SIGNATURE,
                            "Did not decrypt response ["
                                    + response.getID()
                                    + "] since it is not signed"));
        }
        errors.addAll(validateResponse(token, response));
        boolean allAssertionsSigned = true;
        for (Assertion assertion : response.getAssertions()) {
            List<Saml2Error> assertionSignatureErrors =
                    assertion.isSigned()
                            ? OpenSamlSupport.verify(
                                    assertion.getID(),
                                    assertion.getIssuer(),
                                    assertion.getSignature(),
                                    ap.getVerificationX509Credentials(),
                                    ap.getEntityId())
                            : List.of();
            errors.addAll(assertionSignatureErrors);
            allAssertionsSigned = allAssertionsSigned && assertion.isSigned();
            if (!assertionSignatureErrors.isEmpty()) {
                continue;
            }
            if ((responseSigned || assertion.isSigned()) && hasEncryptedElements(assertion)) {
                throw new Saml2AuthenticationException(
                        Saml2Error.decryptionError("No valid decryption credentials found"));
            }
            Saml2Error assertionError = validateAssertion(token, response, assertion);
            if (assertionError != null) {
                errors.add(assertionError);
            }
        }
        if (!responseSigned && !allAssertionsSigned) {
            errors.add(
                    new Saml2Error(
                            Saml2ErrorCodes.INVALID_SIGNATURE,
                            "Either the response or one of the assertions is unsigned. "
                                    + "Please either sign the response or all of the assertions."));
        }
        if (!response.getAssertions().isEmpty() && !hasName(response.getAssertions().getFirst())) {
            errors.add(
                    new Saml2Error(
                            Saml2ErrorCodes.SUBJECT_NOT_FOUND,
                            "Assertion ["
                                    + response.getAssertions().getFirst().getID()
                                    + "] is missing a subject"));
        }
        report(response, errors);
    }

    private static void report(Response response, List<Saml2Error> errors) {
        if (errors.isEmpty()) {
            log.debug("Successfully processed SAML Response [{}]", response.getID());
            return;
        }
        log.debug(
                "Found {} validation errors in SAML response [{}]: {}",
                errors.size(),
                response.getID(),
                errors);
        throw new Saml2AuthenticationException(errors.getFirst());
    }

    private static List<Saml2Error> validateResponse(
            Saml2AuthenticationToken token, Response response) {
        List<Saml2Error> errors = new ArrayList<>();
        List<String> statusCodes = statusCodes(response);
        if (statusCodes.size() != 1 || !StatusCode.SUCCESS.equals(statusCodes.getFirst())) {
            for (String code : statusCodes) {
                errors.add(
                        new Saml2Error(
                                Saml2ErrorCodes.INVALID_RESPONSE,
                                String.format(
                                        "Invalid status [%s] for SAML response [%s]",
                                        code, response.getID())));
            }
        }
        String inResponseTo = response.getInResponseTo();
        Saml2PostAuthenticationRequest stored = token.getAuthenticationRequest();
        if (hasText(inResponseTo)) {
            if (stored == null) {
                errors.add(
                        new Saml2Error(
                                Saml2ErrorCodes.INVALID_IN_RESPONSE_TO,
                                "The response contained an InResponseTo attribute ["
                                        + inResponseTo
                                        + "] but no saved authentication request was found"));
            } else if (!inResponseTo.equals(stored.getId())) {
                errors.add(
                        new Saml2Error(
                                Saml2ErrorCodes.INVALID_IN_RESPONSE_TO,
                                "The InResponseTo attribute ["
                                        + inResponseTo
                                        + "] does not match the ID of the authentication request ["
                                        + stored.getId()
                                        + "]"));
            }
        }
        String destination = response.getDestination();
        String location = token.getRelyingPartyRegistration().getAssertionConsumerServiceLocation();
        if (hasText(destination) && !destination.equals(location)) {
            errors.add(
                    new Saml2Error(
                            Saml2ErrorCodes.INVALID_DESTINATION,
                            "Invalid destination ["
                                    + destination
                                    + "] for SAML response ["
                                    + response.getID()
                                    + "]"));
        }
        String issuer = response.getIssuer() == null ? null : response.getIssuer().getValue();
        String apEntityId =
                token.getRelyingPartyRegistration().getAssertingPartyMetadata().getEntityId();
        if (!hasText(issuer) || !issuer.equals(apEntityId)) {
            errors.add(
                    new Saml2Error(
                            Saml2ErrorCodes.INVALID_ISSUER,
                            String.format(
                                    "Invalid issuer [%s] for SAML response [%s]",
                                    issuer, response.getID())));
        }
        if (response.getAssertions().isEmpty()) {
            errors.add(
                    new Saml2Error(
                            Saml2ErrorCodes.MALFORMED_RESPONSE_DATA,
                            "No assertions found in response."));
        }
        return errors;
    }

    private static List<String> statusCodes(Response response) {
        Status status = response.getStatus();
        if (status == null || status.getStatusCode() == null) {
            return List.of(StatusCode.SUCCESS);
        }
        StatusCode code = status.getStatusCode();
        String parent = code.getValue();
        if (!INCLUDE_CHILD_STATUS_CODES.contains(parent)
                || code.getStatusCode() == null
                || code.getStatusCode().getValue() == null) {
            return Collections.singletonList(parent);
        }
        return List.of(parent, code.getStatusCode().getValue());
    }

    private static Saml2Error validateAssertion(
            Saml2AuthenticationToken token, Response response, Assertion assertion) {
        RelyingPartyRegistration registration = token.getRelyingPartyRegistration();
        Map<String, Object> params = new HashMap<>();
        if (containsInResponseTo(assertion)) {
            Saml2PostAuthenticationRequest stored = token.getAuthenticationRequest();
            params.put(
                    SAML2AssertionValidationParameters.SC_VALID_IN_RESPONSE_TO,
                    stored == null ? null : stored.getId());
        }
        params.put(
                SAML2AssertionValidationParameters.COND_VALID_AUDIENCES,
                Collections.singleton(registration.getEntityId()));
        params.put(
                SAML2AssertionValidationParameters.SC_VALID_RECIPIENTS,
                Collections.singleton(registration.getAssertionConsumerServiceLocation()));
        params.put(
                SAML2AssertionValidationParameters.VALID_ISSUERS,
                Collections.singleton(registration.getAssertingPartyMetadata().getEntityId()));
        params.put(SAML2AssertionValidationParameters.CLOCK_SKEW, Duration.ofMinutes(5));
        ValidationContext context = new ValidationContext(params);
        try {
            if (ASSERTION_VALIDATOR.validate(assertion, context) == ValidationResult.VALID) {
                return null;
            }
        } catch (Exception e) {
            return new Saml2Error(
                    Saml2ErrorCodes.INVALID_ASSERTION,
                    String.format(
                            "Invalid assertion [%s] for SAML response [%s]: %s",
                            assertion.getID(), response.getID(), e.getMessage()));
        }
        return new Saml2Error(
                Saml2ErrorCodes.INVALID_ASSERTION,
                String.format(
                        "Invalid assertion [%s] for SAML response [%s]: %s",
                        assertion.getID(),
                        response.getID(),
                        context.getValidationFailureMessages()));
    }

    private static boolean containsInResponseTo(Assertion assertion) {
        if (assertion.getSubject() == null) {
            return false;
        }
        for (SubjectConfirmation confirmation : assertion.getSubject().getSubjectConfirmations()) {
            SubjectConfirmationData data = confirmation.getSubjectConfirmationData();
            if (data != null && hasText(data.getInResponseTo())) {
                return true;
            }
        }
        return false;
    }

    private static boolean hasEncryptedElements(Assertion assertion) {
        if (assertion.getSubject() != null && assertion.getSubject().getEncryptedID() != null) {
            return true;
        }
        for (AttributeStatement statement : assertion.getAttributeStatements()) {
            if (!statement.getEncryptedAttributes().isEmpty()) {
                return true;
            }
        }
        return false;
    }

    static boolean hasName(Assertion assertion) {
        return assertion != null
                && assertion.getSubject() != null
                && assertion.getSubject().getNameID() != null
                && assertion.getSubject().getNameID().getValue() != null;
    }

    private static Saml2Authentication defaultConverter(ResponseToken responseToken) {
        throw new Saml2AuthenticationException(
                Saml2Error.internalValidationError("No response authentication converter set"));
    }

    // Spring's SAML20AssertionValidators.attributeValidator; signatures are checked separately.
    private static SAML20AssertionValidator assertionValidator() {
        Collection<ConditionValidator> conditions = new ArrayList<>();
        conditions.add(new AudienceRestrictionConditionValidator());
        conditions.add(new DelegationRestrictionConditionValidator());
        conditions.add(
                new ConditionValidator() {
                    @Override
                    public QName getServicedCondition() {
                        return OneTimeUse.DEFAULT_ELEMENT_NAME;
                    }

                    @Override
                    public ValidationResult validate(
                            Condition condition, Assertion assertion, ValidationContext context) {
                        return ValidationResult.VALID;
                    }
                });
        conditions.add(new ProxyRestrictionConditionValidator());
        Collection<SubjectConfirmationValidator> subjects = new ArrayList<>();
        subjects.add(
                new BearerSubjectConfirmationValidator() {
                    // Applications validate their own addresses (Spring gh-7514).
                    @Override
                    protected ValidationResult validateAddress(
                            SubjectConfirmationData confirmationData,
                            Assertion assertion,
                            ValidationContext context,
                            boolean required)
                            throws AssertionValidationException {
                        return ValidationResult.VALID;
                    }
                });
        Collection<StatementValidator> statements = new ArrayList<>();
        return new SAML20AssertionValidator(conditions, subjects, statements, null, null, null) {
            @Override
            protected ValidationResult validateSignature(
                    Assertion token, ValidationContext context) {
                return ValidationResult.VALID;
            }
        };
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }

    /** Main's converter input: the parsed response and the token it came from. */
    public static class ResponseToken {
        private final Response response;
        private final Saml2AuthenticationToken token;

        ResponseToken(Response response, Saml2AuthenticationToken token) {
            this.response = response;
            this.token = token;
        }

        public Response getResponse() {
            return response;
        }

        public Saml2AuthenticationToken getToken() {
            return token;
        }
    }
}
