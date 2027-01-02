package stirling.software.proprietary.policy.webhook;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import stirling.software.common.configuration.InstallationPathConfig;

class WebhookSpoolTest {

    @Test
    void keepsDeliveriesInTheConfigFolder() {
        Path configFolder =
                Path.of(InstallationPathConfig.getConfigPath()).toAbsolutePath().normalize();

        assertThat(new WebhookSpool().dirFor(WebhookIds.newWebhookId()))
                .startsWithRaw(configFolder);
    }

    @Test
    void keepsUsingAnExistingSpoolInTheAppFolder(@TempDir Path app) throws IOException {
        Path existing = Files.createDirectory(app.resolve("policy-webhook-spool"));

        assertThat(WebhookSpool.chooseRoot(app, app.resolve("configs"))).isEqualTo(existing);
    }
}
