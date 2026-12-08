package stirling.software.common.configuration;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;

import org.junit.jupiter.api.Test;

import lombok.Data;

import stirling.software.common.test.MapConfig;

class RelaxedConfigBinderTest {

    @Data
    public static class Saml {
        private String idpCert = "classpath:okta.cert";
        private String spEntityId;
        private boolean enabled;
        private List<String> allowedRoles;
        private Paths customPaths;
    }

    @Data
    public static class Paths {
        private String pipelineDir;
    }

    @Test
    void legacyEnvSpellingBindsCamelCaseFields() {
        MapConfig cfg =
                new MapConfig()
                        .with("SECURITY_SAML2_IDP_CERT", "/certs/idp.crt")
                        .with("SECURITY_SAML2_SP_ENTITY_ID", "sp")
                        .with("SECURITY_SAML2_ENABLED", "true")
                        .with("SECURITY_SAML2_ALLOWED_ROLES", "a,b")
                        .with("SECURITY_SAML2_CUSTOM_PATHS_PIPELINE_DIR", "/p");
        Saml s = new RelaxedConfigBinder(cfg.config()).bind("security.saml2", new Saml());
        assertEquals("/certs/idp.crt", s.getIdpCert());
        assertEquals("sp", s.getSpEntityId());
        assertTrue(s.isEnabled());
        assertEquals(List.of("a", "b"), s.getAllowedRoles());
        assertEquals("/p", s.getCustomPaths().getPipelineDir());
    }

    @Test
    void canonicalEnvSpellingStillBinds() {
        MapConfig cfg = new MapConfig().with("SECURITY_SAML2_IDPCERT", "/x");
        Saml s = new RelaxedConfigBinder(cfg.config()).bind("security.saml2", new Saml());
        assertEquals("/x", s.getIdpCert());
    }

    @Test
    void dottedNamesDoNotUseLegacySplit() {
        MapConfig cfg = new MapConfig().with("security.saml2.idp.cert", "/wrong");
        Saml s = new RelaxedConfigBinder(cfg.config()).bind("security.saml2", new Saml());
        assertEquals("classpath:okta.cert", s.getIdpCert());
    }
}
