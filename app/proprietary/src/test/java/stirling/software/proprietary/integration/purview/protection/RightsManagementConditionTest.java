package stirling.software.proprietary.integration.purview.protection;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.context.assertj.AssertableApplicationContext;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.tool.ToolIOSource;
import stirling.software.common.util.TempFileManager;
import stirling.software.proprietary.connectedaccount.ConnectedAccountService;
import stirling.software.proprietary.policy.engine.ProtectedPdfRuns;
import stirling.software.proprietary.security.database.repository.UserRepository;

/** A server without Purview protection must not construct any of its beans. */
class RightsManagementConditionTest {

    private static final String MICROSOFT = "premium.proFeatures.microsoft.enabled=";
    private static final String RIGHTS = "premium.proFeatures.microsoft.rightsManagement.enabled=";

    private final ApplicationContextRunner runner =
            new ApplicationContextRunner()
                    .withBean(ApplicationProperties.class, () -> mock(ApplicationProperties.class))
                    .withBean(TempFileManager.class, () -> mock(TempFileManager.class))
                    .withBean(ToolIOSource.class, () -> mock(ToolIOSource.class))
                    .withBean(UserRepository.class, () -> mock(UserRepository.class))
                    .withBean(
                            ConnectedAccountService.class,
                            () -> mock(ConnectedAccountService.class))
                    .withUserConfiguration(
                            MipHelper.class,
                            RightsManagementService.class,
                            RightsManagementController.class,
                            ProtectedPdfRuns.class);

    @Test
    void aStockServerHasNone() {
        runner.run(RightsManagementConditionTest::assertAbsent);
    }

    @ParameterizedTest
    @ValueSource(strings = {MICROSOFT + "true", RIGHTS + "true"})
    void oneSwitchAloneIsNotEnough(String property) {
        runner.withPropertyValues(property).run(RightsManagementConditionTest::assertAbsent);
    }

    @Test
    void turningItOnCreatesThemAll() {
        runner.withPropertyValues(MICROSOFT + "true", RIGHTS + "true")
                .run(
                        context ->
                                assertThat(context)
                                        .hasNotFailed()
                                        .hasSingleBean(MipHelper.class)
                                        .hasSingleBean(RightsManagementService.class)
                                        .hasSingleBean(RightsManagementController.class)
                                        .hasSingleBean(ProtectedPdfRuns.class));
    }

    private static void assertAbsent(AssertableApplicationContext context) {
        assertThat(context)
                .hasNotFailed()
                .doesNotHaveBean(MipHelper.class)
                .doesNotHaveBean(RightsManagementService.class)
                .doesNotHaveBean(RightsManagementController.class)
                .doesNotHaveBean(ProtectedPdfRuns.class);
    }
}
