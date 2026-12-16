package stirling.software.common.configuration;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;

import org.junit.jupiter.api.Test;
import org.snakeyaml.engine.v2.api.LoadSettings;

import stirling.software.common.util.YamlHelper;

class SupersededDefaultsTest {

    private static final String TEMPLATE =
            "mcp:\n  fileUrlAllowedHosts: ['oaiusercontent.com', 'openai.com', 'chatgpt.com',"
                    + " 'oaisdmntpr*.blob.core.windows.net']\n";

    private static final String LEGAL_TEMPLATE =
            "legal:\n"
                    + "  termsAndConditions: https://www.stirling.com/terms-conditions\n"
                    + "  privacyPolicy: https://www.stirling.com/privacy-policy\n";

    private YamlHelper yaml(String value) {
        return new YamlHelper(LoadSettings.builder().build(), value);
    }

    @Test
    void oldDefaultList_isReplacedWithTheNewDefault() {
        YamlHelper settings =
                yaml(
                        "mcp:\n  fileUrlAllowedHosts: ['oaiusercontent.com', 'openai.com',"
                                + " 'chatgpt.com']\n");
        YamlHelper template = yaml(TEMPLATE);

        assertTrue(new ConfigInitializer().upgradeSupersededDefaults(settings, template));
        template.updateValuesFromYaml(settings, template);

        assertEquals(
                List.of(
                        "oaiusercontent.com",
                        "openai.com",
                        "chatgpt.com",
                        "oaisdmntpr*.blob.core.windows.net"),
                template.getValueByExactKeyPath("mcp", "fileUrlAllowedHosts"));
    }

    @Test
    void listTheAdminChanged_isKept() {
        YamlHelper settings = yaml("mcp:\n  fileUrlAllowedHosts: ['files.example.com']\n");
        YamlHelper template = yaml(TEMPLATE);

        assertFalse(new ConfigInitializer().upgradeSupersededDefaults(settings, template));
        template.updateValuesFromYaml(settings, template);

        assertEquals(
                List.of("files.example.com"),
                template.getValueByExactKeyPath("mcp", "fileUrlAllowedHosts"));
    }

    @Test
    void emptyListMeaningDisabled_isKept() {
        YamlHelper settings = yaml("mcp:\n  fileUrlAllowedHosts: []\n");

        assertFalse(new ConfigInitializer().upgradeSupersededDefaults(settings, yaml(TEMPLATE)));
    }

    @Test
    void oldLegalUrls_areReplacedWithTheNewDefaults() {
        YamlHelper settings =
                yaml(
                        "legal:\n"
                                + "  termsAndConditions: https://www.stirlingpdf.com/terms\n"
                                + "  privacyPolicy: https://www.stirlingpdf.com/privacy-policy\n");
        YamlHelper template = yaml(LEGAL_TEMPLATE);

        assertTrue(new ConfigInitializer().upgradeSupersededDefaults(settings, template));
        template.updateValuesFromYaml(settings, template);

        assertEquals(
                "https://www.stirling.com/terms-conditions",
                template.getValueByExactKeyPath("legal", "termsAndConditions"));
        assertEquals(
                "https://www.stirling.com/privacy-policy",
                template.getValueByExactKeyPath("legal", "privacyPolicy"));
    }

    @Test
    void olderTermsAndConditionsUrl_isReplaced() {
        YamlHelper settings =
                yaml(
                        "legal:\n"
                                + "  termsAndConditions:"
                                + " https://www.stirlingpdf.com/terms-and-conditions\n");

        assertTrue(
                new ConfigInitializer().upgradeSupersededDefaults(settings, yaml(LEGAL_TEMPLATE)));
        assertEquals(
                "https://www.stirling.com/terms-conditions",
                settings.getValueByExactKeyPath("legal", "termsAndConditions"));
    }

    @Test
    void legalUrlsTheAdminChanged_areKept() {
        YamlHelper settings =
                yaml(
                        "legal:\n"
                                + "  termsAndConditions: https://example.com/terms\n"
                                + "  privacyPolicy: ''\n");
        YamlHelper template = yaml(LEGAL_TEMPLATE);

        assertFalse(new ConfigInitializer().upgradeSupersededDefaults(settings, template));
        template.updateValuesFromYaml(settings, template);

        assertEquals(
                "https://example.com/terms",
                template.getValueByExactKeyPath("legal", "termsAndConditions"));
        assertEquals("", template.getValueByExactKeyPath("legal", "privacyPolicy"));
    }
}
