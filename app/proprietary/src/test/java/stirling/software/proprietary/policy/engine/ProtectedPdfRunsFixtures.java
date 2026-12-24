package stirling.software.proprietary.policy.engine;

import static org.mockito.Mockito.mock;

import java.util.Optional;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.TempFileRegistry;
import stirling.software.proprietary.connectedaccount.ConnectedAccountService;
import stirling.software.proprietary.integration.purview.protection.RightsManagementService;
import stirling.software.proprietary.security.database.repository.UserRepository;

public final class ProtectedPdfRunsFixtures {

    private ProtectedPdfRunsFixtures() {}

    public static ProtectedPdfRuns noAccounts() {
        return new ProtectedPdfRuns(
                mock(RightsManagementService.class),
                mock(ConnectedAccountService.class),
                mock(UserRepository.class),
                operation -> Optional.empty(),
                new TempFileManager(new TempFileRegistry(), new ApplicationProperties()));
    }
}
