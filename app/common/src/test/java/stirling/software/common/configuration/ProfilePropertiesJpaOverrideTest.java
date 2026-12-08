package stirling.software.common.configuration;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Map;

import org.junit.jupiter.api.Test;

class ProfilePropertiesJpaOverrideTest {

    @Test
    void envJpaPropertiesUseSpringMapBinding() {
        Map<String, String> jpa =
                ProfilePropertiesConfigSourceFactory.jpaFromEnv(
                        Map.of(
                                "SPRING_JPA_PROPERTIES_HIBERNATE_DEFAULT_SCHEMA", "custom",
                                "SPRING_JPA_HIBERNATE_DDL_AUTO", "update",
                                "SPRING_JPA_PROPERTIES_", "ignored"));

        assertThat(jpa)
                .containsExactly(
                        Map.entry("spring.jpa.properties.hibernate.default.schema", "custom"));
    }

    @Test
    void translatedKeysTargetEveryPersistenceUnit() {
        Map<String, String> out =
                ProfilePropertiesConfigSourceFactory.translate(
                        Map.of("spring.jpa.properties.hibernate.x", "y"));

        for (String unit : ProfilePropertiesConfigSourceFactory.PERSISTENCE_UNITS) {
            assertThat(out)
                    .containsEntry(
                            "quarkus.hibernate-orm.\""
                                    + unit
                                    + "\".unsupported-properties.\"hibernate.x\"",
                            "y");
        }
    }
}
