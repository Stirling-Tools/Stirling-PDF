package stirling.software.common.configuration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.DisabledOnOs;
import org.junit.jupiter.api.condition.OS;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.core.env.Environment;
import org.springframework.mock.env.MockEnvironment;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.ApplicationProperties.Premium.ProFeatures.Microsoft;

class RightsManagementGuardTest {

    @TempDir Path dir;

    private final ApplicationProperties properties = new ApplicationProperties();
    private final Microsoft microsoft = properties.getPremium().getProFeatures().getMicrosoft();

    @Test
    void doesNotLookForAHelperWhenOff() {
        microsoft.setEnabled(true);
        Environment untouched = mock(Environment.class);
        new RightsManagementGuard(properties, untouched);
        verifyNoInteractions(untouched);
    }

    @Test
    void turnsOffWithoutTheHelper() {
        turnOn(dir.resolve("missing"));
        new RightsManagementGuard(properties, new MockEnvironment());
        assertThat(microsoft.rightsManagementEnabled()).isFalse();
        assertThat(microsoft.isEnabled()).isTrue();
    }

    @Test
    @DisabledOnOs(OS.WINDOWS)
    void staysOnWithAWorkingHelper() throws IOException {
        turnOn(helper("[ \"$1\" = version ]"));
        new RightsManagementGuard(properties, new MockEnvironment());
        assertThat(microsoft.rightsManagementEnabled()).isTrue();
    }

    @Test
    @DisabledOnOs(OS.WINDOWS)
    void turnsOffInSaasWithoutStartingTheHelper() throws IOException {
        Path started = dir.resolve("started");
        turnOn(helper("touch '" + started + "'"));
        MockEnvironment saas = new MockEnvironment();
        saas.setActiveProfiles("security", "saas");
        new RightsManagementGuard(properties, saas);
        assertThat(microsoft.rightsManagementEnabled()).isFalse();
        assertThat(started).doesNotExist();
    }

    private void turnOn(Path helper) {
        microsoft.setEnabled(true);
        microsoft.getRightsManagement().setEnabled(true);
        microsoft.getRightsManagement().setHelperPath(helper.toString());
    }

    private Path helper(String script) throws IOException {
        Path helper = Files.writeString(dir.resolve("helper"), "#!/bin/sh\n" + script + "\n");
        Files.setPosixFilePermissions(helper, PosixFilePermissions.fromString("rwx------"));
        return helper;
    }
}
