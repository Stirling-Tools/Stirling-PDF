package stirling.software.proprietary.security.resource;

import java.net.URI;
import java.net.URL;
import java.security.interfaces.RSAPublicKey;
import java.text.ParseException;
import java.time.Instant;
import java.util.Date;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;
import java.util.stream.Collectors;

import javax.crypto.SecretKey;

import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.KeySourceException;
import com.nimbusds.jose.jwk.JWK;
import com.nimbusds.jose.jwk.JWKMatcher;
import com.nimbusds.jose.jwk.JWKSelector;
import com.nimbusds.jose.jwk.source.ImmutableSecret;
import com.nimbusds.jose.jwk.source.JWKSource;
import com.nimbusds.jose.jwk.source.JWKSourceBuilder;
import com.nimbusds.jose.proc.BadJOSEException;
import com.nimbusds.jose.proc.JWSVerificationKeySelector;
import com.nimbusds.jose.proc.SecurityContext;
import com.nimbusds.jose.proc.SingleKeyJWSKeySelector;
import com.nimbusds.jose.util.DefaultResourceRetriever;
import com.nimbusds.jwt.JWT;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.JWTParser;
import com.nimbusds.jwt.PlainJWT;
import com.nimbusds.jwt.proc.DefaultJWTProcessor;

import stirling.software.common.security.BadJwtException;
import stirling.software.common.security.Jwt;
import stirling.software.common.security.JwtDecoder;
import stirling.software.common.security.JwtException;
import stirling.software.common.security.OAuth2Error;
import stirling.software.common.security.oauth2.JwtValidationException;
import stirling.software.common.security.oauth2.JwtValidators;
import stirling.software.common.security.oauth2.OAuth2TokenValidator;
import stirling.software.common.security.oauth2.OAuth2TokenValidatorResult;
import stirling.software.common.security.oauth2.SignatureAlgorithm;

/** Port of Spring's {@code NimbusJwtDecoder}: Nimbus verifies, Spring-style validators check. */
public final class NimbusJwtDecoder implements JwtDecoder {

    private static final String DECODING_ERROR_MESSAGE_TEMPLATE =
            "An error occurred while attempting to decode the Jwt: %s";

    private final DefaultJWTProcessor<SecurityContext> processor;
    private OAuth2TokenValidator<Jwt> validator = JwtValidators.createDefault();

    private NimbusJwtDecoder(DefaultJWTProcessor<SecurityContext> processor) {
        this.processor = processor;
    }

    public void setJwtValidator(OAuth2TokenValidator<Jwt> validator) {
        this.validator = validator;
    }

    @Override
    public Jwt decode(String token) throws JwtException {
        JWT parsed;
        try {
            parsed = JWTParser.parse(token);
        } catch (ParseException e) {
            throw new BadJwtException(
                    String.format(DECODING_ERROR_MESSAGE_TEMPLATE, "Malformed token"), e);
        }
        if (parsed instanceof PlainJWT) {
            throw new BadJwtException(
                    "Unsupported algorithm of " + parsed.getHeader().getAlgorithm());
        }
        Jwt jwt = createJwt(token, parsed);
        OAuth2TokenValidatorResult result = validator.validate(jwt);
        if (result.hasErrors()) {
            String description =
                    result.getErrors().stream()
                            .map(OAuth2Error::getDescription)
                            .filter(d -> d != null && !d.isEmpty())
                            .findFirst()
                            .orElse("Unable to validate Jwt");
            throw new JwtValidationException(
                    String.format(DECODING_ERROR_MESSAGE_TEMPLATE, description),
                    result.getErrors());
        }
        return jwt;
    }

    private Jwt createJwt(String token, JWT parsed) {
        try {
            JWTClaimsSet claims = processor.process(parsed, null);
            Map<String, Object> headers = new LinkedHashMap<>(parsed.getHeader().toJSONObject());
            Map<String, Object> converted = convertClaims(claims.getClaims());
            return new Jwt(
                    token,
                    (Instant) converted.get("iat"),
                    (Instant) converted.get("exp"),
                    headers,
                    converted);
        } catch (KeySourceException e) {
            if (e.getCause() instanceof ParseException) {
                throw new JwtException(
                        String.format(DECODING_ERROR_MESSAGE_TEMPLATE, "Malformed Jwk set"), e);
            }
            throw new JwtException(
                    String.format(DECODING_ERROR_MESSAGE_TEMPLATE, e.getMessage()), e);
        } catch (JOSEException e) {
            throw new JwtException(
                    String.format(DECODING_ERROR_MESSAGE_TEMPLATE, e.getMessage()), e);
        } catch (BadJOSEException e) {
            throw new BadJwtException(
                    String.format(DECODING_ERROR_MESSAGE_TEMPLATE, e.getMessage()), e);
        } catch (RuntimeException e) {
            if (e.getCause() instanceof ParseException) {
                throw new BadJwtException(
                        String.format(DECODING_ERROR_MESSAGE_TEMPLATE, "Malformed payload"), e);
            }
            throw new BadJwtException(
                    String.format(DECODING_ERROR_MESSAGE_TEMPLATE, e.getMessage()), e);
        }
    }

    // MappedJwtClaimSetConverter: time claims to Instant, aud to a list, iss as a string.
    static Map<String, Object> convertClaims(Map<String, Object> raw) {
        Map<String, Object> out = new LinkedHashMap<>(raw);
        for (String name : List.of("exp", "iat", "nbf")) {
            Object v = out.get(name);
            if (v instanceof Date d) {
                out.put(name, d.toInstant());
            } else if (v instanceof Number n) {
                out.put(name, Instant.ofEpochSecond(n.longValue()));
            }
        }
        Object aud = out.get("aud");
        if (aud instanceof String s) {
            out.put("aud", List.of(s));
        } else if (aud instanceof java.util.Collection<?> c) {
            out.put("aud", c.stream().map(String::valueOf).toList());
        }
        Object iss = out.get("iss");
        if (iss instanceof URL || iss instanceof URI) {
            out.put("iss", iss.toString());
        }
        Object sub = out.get("sub");
        if (sub != null && !(sub instanceof String)) {
            out.put("sub", sub.toString());
        }
        return out;
    }

    public static JwkSetUriJwtDecoderBuilder withJwkSetUri(String jwkSetUri) {
        return new JwkSetUriJwtDecoderBuilder(jwkSetUri, null);
    }

    /** OIDC discovery (then RFC 8414) for the JWK set; issuer validated, algorithms discovered. */
    public static JwkSetUriJwtDecoderBuilder withIssuerLocation(String issuer) {
        return new JwkSetUriJwtDecoderBuilder(null, issuer);
    }

    public static PublicKeyJwtDecoderBuilder withPublicKey(RSAPublicKey key) {
        return new PublicKeyJwtDecoderBuilder(key);
    }

    public static SecretKeyJwtDecoderBuilder withSecretKey(SecretKey key) {
        return new SecretKeyJwtDecoderBuilder(key);
    }

    private static DefaultJWTProcessor<SecurityContext> processor() {
        DefaultJWTProcessor<SecurityContext> p = new DefaultJWTProcessor<>();
        // Spring checks typ and claims through its validators instead.
        p.setJWSTypeVerifier((type, context) -> {});
        p.setJWTClaimsSetVerifier((claims, context) -> {});
        return p;
    }

    public static final class JwkSetUriJwtDecoderBuilder {
        private final String jwkSetUri;
        private final String issuer;
        private final Set<SignatureAlgorithm> algorithms = new LinkedHashSet<>();

        private JwkSetUriJwtDecoderBuilder(String jwkSetUri, String issuer) {
            this.jwkSetUri = jwkSetUri;
            this.issuer = issuer;
        }

        public JwkSetUriJwtDecoderBuilder jwsAlgorithm(SignatureAlgorithm algorithm) {
            algorithms.add(algorithm);
            return this;
        }

        public JwkSetUriJwtDecoderBuilder jwsAlgorithms(
                Consumer<Set<SignatureAlgorithm>> consumer) {
            consumer.accept(algorithms);
            return this;
        }

        public NimbusJwtDecoder build() {
            String uri = jwkSetUri != null ? jwkSetUri : IssuerDiscovery.jwksUri(issuer);
            JWKSource<SecurityContext> source;
            try {
                // Spring: 30s timeouts, no size cap, no rate limit, keep the set until a kid
                // misses.
                source =
                        JWKSourceBuilder.create(
                                        URI.create(uri).toURL(),
                                        new DefaultResourceRetriever(30_000, 30_000, 0))
                                .rateLimited(false)
                                .refreshAheadCache(false)
                                .cache(Long.MAX_VALUE / 2, 30_000)
                                .build();
            } catch (java.net.MalformedURLException e) {
                throw new IllegalArgumentException("Invalid JWK Set URL " + uri, e);
            }
            Set<JWSAlgorithm> jws;
            if (!algorithms.isEmpty()) {
                jws =
                        algorithms.stream()
                                .map(a -> JWSAlgorithm.parse(a.name()))
                                .collect(Collectors.toSet());
            } else if (issuer != null) {
                jws = discoverAlgorithms(source);
            } else {
                jws = Set.of(JWSAlgorithm.RS256);
            }
            DefaultJWTProcessor<SecurityContext> p = processor();
            p.setJWSKeySelector(new JWSVerificationKeySelector<>(jws, source));
            NimbusJwtDecoder decoder = new NimbusJwtDecoder(p);
            if (issuer != null) {
                decoder.setJwtValidator(JwtValidators.createDefaultWithIssuer(issuer));
            }
            return decoder;
        }

        private static Set<JWSAlgorithm> discoverAlgorithms(JWKSource<SecurityContext> source) {
            Set<JWSAlgorithm> found = new HashSet<>();
            try {
                List<JWK> keys =
                        source.get(
                                new JWKSelector(new JWKMatcher.Builder().publicOnly(true).build()),
                                null);
                for (JWK key : keys) {
                    if (key.getAlgorithm() != null) {
                        found.add(JWSAlgorithm.parse(key.getAlgorithm().getName()));
                    } else if (key.getKeyType() != null) {
                        found.addAll(
                                JWSAlgorithm.Family.SIGNATURE.stream()
                                        .filter(
                                                a ->
                                                        com.nimbusds.jose.jwk.KeyType.forAlgorithm(
                                                                        a)
                                                                == key.getKeyType())
                                        .toList());
                    }
                }
            } catch (KeySourceException e) {
                throw new IllegalStateException("Failed to load JWK set to discover algorithms", e);
            }
            if (found.isEmpty()) {
                throw new IllegalStateException("Failed to find any algorithms from the JWK set");
            }
            return found;
        }
    }

    public static final class PublicKeyJwtDecoderBuilder {
        private final RSAPublicKey key;
        private JWSAlgorithm algorithm = JWSAlgorithm.RS256;

        private PublicKeyJwtDecoderBuilder(RSAPublicKey key) {
            this.key = key;
        }

        public PublicKeyJwtDecoderBuilder signatureAlgorithm(SignatureAlgorithm algorithm) {
            this.algorithm = JWSAlgorithm.parse(algorithm.name());
            return this;
        }

        public NimbusJwtDecoder build() {
            DefaultJWTProcessor<SecurityContext> p = processor();
            p.setJWSKeySelector(new SingleKeyJWSKeySelector<>(algorithm, key));
            return new NimbusJwtDecoder(p);
        }
    }

    public static final class SecretKeyJwtDecoderBuilder {
        private final SecretKey key;
        private JWSAlgorithm algorithm = JWSAlgorithm.HS256;

        private SecretKeyJwtDecoderBuilder(SecretKey key) {
            this.key = key;
        }

        public SecretKeyJwtDecoderBuilder macAlgorithm(String algorithm) {
            this.algorithm = JWSAlgorithm.parse(algorithm);
            return this;
        }

        public NimbusJwtDecoder build() {
            DefaultJWTProcessor<SecurityContext> p = processor();
            p.setJWSKeySelector(
                    new JWSVerificationKeySelector<>(algorithm, new ImmutableSecret<>(key)));
            return new NimbusJwtDecoder(p);
        }
    }
}
