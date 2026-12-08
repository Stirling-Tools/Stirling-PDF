package stirling.software.proprietary.security.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static stirling.software.proprietary.testsupport.TestMocks.mockEvent;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicLong;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import io.agroal.api.AgroalDataSource;
import io.agroal.api.configuration.supplier.AgroalDataSourceConfigurationSupplier;
import io.agroal.api.security.NamePrincipal;
import io.agroal.narayana.NarayanaTransactionIntegration;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.proprietary.data.TransactionSynchronization;
import stirling.software.proprietary.data.TransactionSynchronizationManager;
import stirling.software.proprietary.data.TransactionTemplate;
import stirling.software.proprietary.data.support.JtaPlatformTransactionManager;
import stirling.software.proprietary.security.database.DatabaseNotificationServiceInterface;
import stirling.software.proprietary.testsupport.ReflectionTestUtils;
import stirling.software.proprietary.testsupport.jpa.JtaEnvironment;

class DatabaseServiceExportAfterCommitTest {

    @TempDir Path backupDir;

    private AgroalDataSource dataSource;
    private DatabaseNotificationServiceInterface notifications;
    private DatabaseService databaseService;

    @BeforeEach
    void setUp() throws Exception {
        // One-connection JTA pool, as Agroal runs in the app, so a second checkout would block
        JtaEnvironment.startArc();
        String url = "jdbc:h2:mem:" + UUID.randomUUID() + ";DB_CLOSE_DELAY=-1";
        dataSource =
                AgroalDataSource.from(
                        new AgroalDataSourceConfigurationSupplier()
                                .connectionPoolConfiguration(
                                        pool ->
                                                pool.maxSize(1)
                                                        .acquisitionTimeout(
                                                                java.time.Duration.ofSeconds(1))
                                                        .transactionIntegration(
                                                                new NarayanaTransactionIntegration(
                                                                        JtaEnvironment.tm(),
                                                                        JtaEnvironment.tsr()))
                                                        .connectionFactoryConfiguration(
                                                                cf ->
                                                                        cf.jdbcUrl(url)
                                                                                .principal(
                                                                                        new NamePrincipal(
                                                                                                "sa")))));

        notifications = mock(DatabaseNotificationServiceInterface.class);
        databaseService =
                new DatabaseService(
                        new ApplicationProperties.Datasource(),
                        dataSource,
                        notifications,
                        mockEvent());
        ReflectionTestUtils.setField(databaseService, "BACKUP_DIR", backupDir);
    }

    @AfterEach
    void tearDown() {
        dataSource.close();
        JtaEnvironment.stopArc();
    }

    @Test
    void exportAfterCommitReusesTheTransactionConnectionInsteadOfWaitingForAnother()
            throws Exception {
        TransactionTemplate tx =
                new TransactionTemplate(new JtaPlatformTransactionManager(JtaEnvironment.tm()));
        AtomicLong exportMillis = new AtomicLong();

        tx.executeWithoutResult(
                status -> {
                    // The transaction holds the pool's only connection, as a JPA write would
                    try (var conn = dataSource.getConnection();
                            var stmt = conn.createStatement()) {
                        stmt.execute("SELECT 1");
                    } catch (java.sql.SQLException e) {
                        throw new IllegalStateException(e);
                    }
                    TransactionSynchronizationManager.registerSynchronization(
                            new TransactionSynchronization() {
                                @Override
                                public void afterCommit() {
                                    long start = System.nanoTime();
                                    databaseService.exportDatabase();
                                    exportMillis.set((System.nanoTime() - start) / 1_000_000);
                                }
                            });
                });

        assertThat(exportMillis.get()).isLessThan(1_000);
        try (var backups = Files.list(backupDir)) {
            assertThat(backups.map(p -> p.getFileName().toString()))
                    .anyMatch(n -> n.startsWith(DatabaseService.BACKUP_PREFIX));
        }
        verify(notifications, never()).notifyBackupsFailure(anyString(), anyString());
    }
}
