package stirling.software.common.util;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;
import java.time.Duration;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.DisabledOnOs;
import org.junit.jupiter.api.condition.OS;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.mock.env.MockEnvironment;

class RightsManagementSupportTest {

    private static final Duration LONG = Duration.ofSeconds(20);

    @TempDir Path dir;

    @Test
    void reportsAMissingOrBlankHelper() {
        assertThat(RightsManagementSupport.check(dir.resolve("none").toString(), LONG))
                .hasValueSatisfying(problem -> assertThat(problem).contains("not installed"));
        assertThat(RightsManagementSupport.check("", LONG)).isPresent();
        assertThat(RightsManagementSupport.check(dir.toString(), LONG)).isPresent();
    }

    @Test
    @DisabledOnOs(OS.WINDOWS)
    void reportsAHelperThatIsNotExecutableOrFailsOrHangs() throws IOException {
        assertThat(RightsManagementSupport.check(helper("exit 0", "rw-------"), LONG))
                .hasValueSatisfying(problem -> assertThat(problem).contains("not executable"));
        assertThat(RightsManagementSupport.check(helper("exit 127", "rwx------"), LONG))
                .hasValueSatisfying(problem -> assertThat(problem).contains("127"));
        assertThat(
                        RightsManagementSupport.check(
                                helper("exec sleep 30", "rwx------"), Duration.ofMillis(300)))
                .hasValueSatisfying(problem -> assertThat(problem).contains("did not respond"));
    }

    @Test
    @DisabledOnOs(OS.WINDOWS)
    void startsAWorkingHelperOnlyOnce() throws IOException {
        Path runs = dir.resolve("runs");
        String helper = helper("echo run >> '" + runs + "'", "rwx------");
        MockEnvironment environment = new MockEnvironment();
        assertThat(RightsManagementSupport.problem(environment, helper)).isEmpty();
        assertThat(RightsManagementSupport.problem(environment, helper)).isEmpty();
        assertThat(Files.readAllLines(runs)).hasSize(1);
    }

    private String helper(String script, String permissions) throws IOException {
        Path helper = Files.createTempFile(dir, "helper", "");
        Files.writeString(helper, "#!/bin/sh\n" + script + "\n");
        Files.setPosixFilePermissions(helper, PosixFilePermissions.fromString(permissions));
        return helper.toString();
    }
}
