package stirling.software.proprietary.policy.webhook;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.file.Path;

import org.junit.jupiter.api.Test;

import stirling.software.common.configuration.InstallationPathConfig;

class WebhookSpoolTest {

    @Test
    void keepsDeliveriesInTheConfigFolder() {
        Path configFolder =
                Path.of(InstallationPathConfig.getConfigPath()).toAbsolutePath().normalize();

        assertThat(new WebhookSpool().dirFor(WebhookIds.newWebhookId()))
                .startsWithRaw(configFolder);
    }
}
