package stirling.software.proprietary.security.configuration;

import java.util.Locale;

import javax.sql.DataSource;

import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.jdbc.DataSourceBuilder;
import org.springframework.boot.jdbc.DatabaseDriver;
import org.springframework.boot.persistence.autoconfigure.EntityScan;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Primary;
import org.springframework.context.annotation.Profile;
import org.springframework.data.jpa.repository.config.EnableJpaRepositories;
import org.springframework.util.ClassUtils;

import lombok.Getter;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.configuration.InstallationPathConfig;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.exception.UnsupportedProviderException;

@Slf4j
@Getter
@Configuration
@EnableJpaRepositories(
        basePackages = {
            "stirling.software.proprietary.security.database.repository",
            "stirling.software.proprietary.security.repository",
            "stirling.software.proprietary.repository",
            "stirling.software.proprietary.storage.repository",
            "stirling.software.proprietary.workflow.repository",
            "stirling.software.proprietary.policy.asset",
            "stirling.software.proprietary.policy.store",
            "stirling.software.proprietary.policy.source",
            "stirling.software.proprietary.policy.migration",
            "stirling.software.proprietary.policy.ledger",
            "stirling.software.proprietary.accountlink",
            "stirling.software.proprietary.serverregistration",
            "stirling.software.proprietary.access.repository",
            "stirling.software.proprietary.integration.repository",
            "stirling.software.proprietary.connectedaccount",
            "stirling.software.proprietary.failure"
        })
@EntityScan({
    "stirling.software.proprietary.security.model",
    "stirling.software.proprietary.model",
    "stirling.software.proprietary.storage.model",
    "stirling.software.proprietary.workflow.model",
    "stirling.software.proprietary.policy.asset",
    "stirling.software.proprietary.policy.store",
    "stirling.software.proprietary.policy.source",
    "stirling.software.proprietary.policy.migration",
    "stirling.software.proprietary.policy.ledger",
    "stirling.software.proprietary.accountlink",
    "stirling.software.proprietary.serverregistration",
    "stirling.software.proprietary.access.model",
    "stirling.software.proprietary.integration.model",
    "stirling.software.proprietary.connectedaccount",
    "stirling.software.proprietary.failure"
})
public class DatabaseConfig {

    public final String DATASOURCE_DEFAULT_URL;

    public static final String DATASOURCE_URL_TEMPLATE = "jdbc:%s://%s:%4d/%s";
    public static final String DEFAULT_USERNAME = "sa";

    private final ApplicationProperties.Datasource datasource;

    /** Opens the configured database; entitlement checks must read this same database. */
    public DatabaseConfig(ApplicationProperties.Datasource datasource) {
        DATASOURCE_DEFAULT_URL =
                "jdbc:h2:file:"
                        + InstallationPathConfig.getConfigPath()
                        + "stirling-pdf-DB-2.3.232;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE;MODE=PostgreSQL";
        log.debug("Database URL: {}", DATASOURCE_DEFAULT_URL);
        this.datasource = datasource;
    }

    /** Uses the configured database without falling back on an entitlement failure. */
    @Bean
    @Qualifier("dataSource")
    @Primary
    @Profile("!saas")
    public DataSource dataSource() throws UnsupportedProviderException {
        DataSourceBuilder<?> dataSourceBuilder = DataSourceBuilder.create();

        if (!datasource.isEnableCustomDatabase()) {
            return useDefaultDataSource(dataSourceBuilder);
        }

        return useCustomDataSource(dataSourceBuilder);
    }

    private DataSource useDefaultDataSource(DataSourceBuilder<?> dataSourceBuilder) {
        // Support AOT training: override URL via system property to avoid H2 file lock
        // conflicts when the AOT RECORD phase starts a second Spring context
        String overrideUrl = System.getProperty("stirling.datasource.url");
        String url =
                (overrideUrl != null && !overrideUrl.isBlank())
                        ? overrideUrl
                        : DATASOURCE_DEFAULT_URL;

        log.info("Using default H2 database");

        dataSourceBuilder
                .url(url)
                .driverClassName(DatabaseDriver.H2.getDriverClassName())
                .username(DEFAULT_USERNAME);

        return dataSourceBuilder.build();
    }

    private DataSource useCustomDataSource(DataSourceBuilder<?> dataSourceBuilder)
            throws UnsupportedProviderException {
        log.info("Using custom database configuration");

        String driverClassName = null;
        if (!datasource.getCustomDatabaseUrl().isBlank()) {
            if (datasource.getCustomDatabaseUrl().contains("postgresql")) {
                driverClassName = DatabaseDriver.POSTGRESQL.getDriverClassName();
                dataSourceBuilder.driverClassName(driverClassName);
            }

            dataSourceBuilder.url(datasource.getCustomDatabaseUrl());
        } else {
            driverClassName = getDriverClassName(datasource.getType());
            dataSourceBuilder.driverClassName(driverClassName);
            dataSourceBuilder.url(
                    generateCustomDataSourceUrl(
                            datasource.getType(),
                            datasource.getHostName(),
                            datasource.getPort(),
                            datasource.getName()));
        }
        if (driverClassName == null) {
            // Boot derives the driver from the JDBC URL at build() time; resolve it the same way
            // so the guard below sees the effective driver for mixed-case postgresql URLs too.
            driverClassName =
                    DatabaseDriver.fromJdbcUrl(datasource.getCustomDatabaseUrl())
                            .getDriverClassName();
        }
        if (DatabaseDriver.POSTGRESQL.getDriverClassName().equals(driverClassName)
                && !ClassUtils.isPresent(driverClassName, DatabaseConfig.class.getClassLoader())) {
            throw new IllegalStateException(
                    "system.datasource.enableCustomDatabase=true selects PostgreSQL, but this"
                            + " image was built without the PostgreSQL JDBC driver (custom"
                            + " databases require a Team or Enterprise licence). Use the fat"
                            + " image, rebuild with INCLUDE_POSTGRES_DRIVER=true, or disable"
                            + " enableCustomDatabase to use the built-in H2 database.");
        }
        dataSourceBuilder.username(datasource.getUsername());
        dataSourceBuilder.password(datasource.getPassword());

        return dataSourceBuilder.build();
    }

    /**
     * Generate the URL the <code>DataSource</code> will use to connect to the database
     *
     * @param dataSourceType the type of the database
     * @param hostname the host name
     * @param port the port number to use for the database
     * @param dataSourceName the name the database to connect to
     * @return the <code>DataSource</code> URL
     */
    private String generateCustomDataSourceUrl(
            String dataSourceType, String hostname, Integer port, String dataSourceName) {
        return DATASOURCE_URL_TEMPLATE.formatted(dataSourceType, hostname, port, dataSourceName);
    }

    /**
     * Selects the database driver based on the type of database chosen.
     *
     * @param driverName the type of the driver (e.g. 'h2', 'postgresql')
     * @return the fully qualified driver for the database chosen
     * @throws UnsupportedProviderException when an unsupported database is selected
     */
    private String getDriverClassName(String driverName) throws UnsupportedProviderException {
        try {
            ApplicationProperties.Driver driver =
                    ApplicationProperties.Driver.valueOf(driverName.toUpperCase(Locale.ROOT));

            return switch (driver) {
                case H2 -> {
                    log.debug("H2 driver selected");
                    yield DatabaseDriver.H2.getDriverClassName();
                }
                case POSTGRESQL -> {
                    log.debug("Postgres driver selected");
                    yield DatabaseDriver.POSTGRESQL.getDriverClassName();
                }
                default -> {
                    log.warn("{} driver selected", driverName);
                    throw new UnsupportedProviderException(
                            driverName + " is not currently supported");
                }
            };
        } catch (IllegalArgumentException e) {
            log.warn("Unknown driver: {}", driverName);
            throw new UnsupportedProviderException(driverName + " is not currently supported");
        }
    }
}
