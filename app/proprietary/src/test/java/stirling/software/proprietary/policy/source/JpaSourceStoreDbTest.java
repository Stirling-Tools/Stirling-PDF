package stirling.software.proprietary.policy.source;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Map;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.SpringBootConfiguration;
import org.springframework.boot.autoconfigure.AutoConfigurationPackage;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.TestPropertySource;

import jakarta.persistence.EntityManager;

import stirling.software.proprietary.integration.crypto.CredentialEncryption;

import tools.jackson.databind.json.JsonMapper;

/** Webhook lookups against a real (H2) database. */
@DataJpaTest
@Import(CredentialEncryption.class)
@TestPropertySource(
        properties =
                "stirling.security.credentialEncryptionKey="
                        + "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=")
class JpaSourceStoreDbTest {

    private static final String ID = "hook_id-0123456789";

    @Autowired private SourceRepository repository;
    @Autowired private EntityManager em;

    @Test
    void findsOnlyTheWebhookSourceWithExactlyThisId() {
        JpaSourceStore store = store();
        Source wanted = store.save(source("wanted", "webhook", Map.of("webhookId", ID)));
        store.save(source("longer", "webhook", Map.of("webhookId", ID + "x")));
        store.save(source("wildcard", "webhook", Map.of("webhookId", "hookXid-0123456789")));
        store.save(source("named " + ID, "webhook", Map.of("webhookId", "another-id-0123456")));
        store.save(source("folder", "folder", Map.of("webhookId", ID)));

        assertThat(store.findByWebhookId(ID)).contains(wanted);
        assertThat(store.findByWebhookId("no-such-id-0123456")).isEmpty();
        assertThat(repository.findPossibleWebhooks("no-such-id-0123456")).isEmpty();
    }

    @Test
    void stillFindsASourceStoredAsLegacyCiphertext() {
        JpaSourceStore store = store();
        Source saved = store.save(source("legacy", "webhook", Map.of("webhookId", ID)));
        SourceEntity row = repository.findById(saved.id()).orElseThrow();
        row.setSourceJson(CredentialEncryption.encrypt(row.getSourceJson()));
        repository.saveAndFlush(row);
        em.clear();

        assertThat(store.findByWebhookId(ID)).contains(saved);
    }

    private JpaSourceStore store() {
        return new JpaSourceStore(repository, JsonMapper.builder().build());
    }

    private static Source source(String name, String type, Map<String, Object> options) {
        return new Source(null, name, type, options, true, "owner", 1L);
    }

    @SpringBootConfiguration
    @AutoConfigurationPackage
    static class TestApp {}
}
