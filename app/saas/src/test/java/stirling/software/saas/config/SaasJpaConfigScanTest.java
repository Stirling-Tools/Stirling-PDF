package stirling.software.saas.config;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Enumeration;
import java.util.List;
import java.util.Properties;

import org.junit.jupiter.api.Test;

/**
 * Guards the persistence units' {@code packages} (formerly {@code SaasJpaConfig}'s scan paths) from
 * drifting out of sync with the actual entity and repository packages; a missing package goes
 * undetected until a runtime "unknown entity" failure that Mockito-based tests can't catch.
 */
class SaasJpaConfigScanTest {

    private static final List<String> EXPECTED_REPO_PACKAGES =
            List.of(
                    "stirling.software.saas.repository",
                    "stirling.software.saas.billing.repository",
                    "stirling.software.saas.ai.repository",
                    "stirling.software.saas.payg.repository",
                    "stirling.software.saas.payg.bundle");

    private static final List<String> EXPECTED_ENTITY_PACKAGES =
            List.of(
                    "stirling.software.saas.model",
                    "stirling.software.saas.billing.model",
                    "stirling.software.saas.ai.model",
                    "stirling.software.saas.payg");

    private static List<String> unitPackages(String unit) throws IOException {
        List<String> packages = new ArrayList<>();
        Enumeration<URL> files =
                SaasJpaConfigScanTest.class
                        .getClassLoader()
                        .getResources("META-INF/microprofile-config.properties");
        while (files.hasMoreElements()) {
            Properties props = new Properties();
            try (InputStream in = files.nextElement().openStream()) {
                props.load(in);
            }
            String value = props.getProperty("quarkus.hibernate-orm.\"" + unit + "\".packages");
            if (value != null) {
                Arrays.stream(value.split(",")).map(String::trim).forEach(packages::add);
            }
        }
        return packages;
    }

    private static boolean covered(List<String> roots, String pkg) {
        return roots.stream().anyMatch(r -> pkg.equals(r) || pkg.startsWith(r + "."));
    }

    @Test
    void persistenceUnitsIncludeAllExpectedRepositoryPackages() throws IOException {
        for (String unit : List.of("postgresql", "h2")) {
            List<String> roots = unitPackages(unit);
            assertThat(roots).as("unit %s must declare its packages", unit).isNotEmpty();
            assertThat(EXPECTED_REPO_PACKAGES)
                    .as("Every package holding repositories must be mapped by unit %s", unit)
                    .allMatch(p -> covered(roots, p));
        }
    }

    @Test
    void persistenceUnitsIncludeAllExpectedEntityPackages() throws IOException {
        for (String unit : List.of("postgresql", "h2")) {
            List<String> roots = unitPackages(unit);
            assertThat(EXPECTED_ENTITY_PACKAGES)
                    .as("Every package holding @Entity classes must be mapped by unit %s", unit)
                    .allMatch(p -> covered(roots, p));
        }
    }
}
