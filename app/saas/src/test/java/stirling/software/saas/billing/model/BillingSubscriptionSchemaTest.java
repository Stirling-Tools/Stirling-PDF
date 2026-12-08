package stirling.software.saas.billing.model;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import stirling.software.proprietary.data.JdbcTemplate;
import stirling.software.saas.billing.repository.BillingSubscriptionRepository;
import stirling.software.saas.test.TestJpa;

class BillingSubscriptionSchemaTest {
    private TestJpa jpa;
    private BillingSubscriptionRepository subscriptions;
    private JdbcTemplate jdbc;

    @BeforeEach
    void boot() {
        jpa =
                TestJpa.boot(
                        Map.of(
                                "hibernate.default_schema", "stirling_pdf",
                                "hibernate.hbm2ddl.schema_filter_provider",
                                        "org.hibernate.tool.schema.internal.DefaultSchemaFilterProvider"),
                        BillingSubscription.class.getPackageName());
        subscriptions = jpa.repository(BillingSubscriptionRepository.class);
        jdbc = jpa.jdbc();
    }

    @AfterEach
    void close() {
        jpa.close();
    }

    @Test
    void readsStripeMirrorFromPublicDespiteApplicationDefaultSchema() {
        UUID userId = UUID.randomUUID();
        jdbc.update(
                "INSERT INTO public.billing_subscriptions (id, user_id, status, created_at, updated_at) VALUES (?, ?, 'active', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)",
                "sub_preview",
                userId);

        assertThat(subscriptions.existsActivePaidSubscriptionForUser(userId)).isTrue();
        assertThat(subscriptions.findLatestActiveSubscription(userId))
                .get()
                .extracting(BillingSubscription::getId)
                .isEqualTo("sub_preview");
    }
}
