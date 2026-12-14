package stirling.software.proprietary.security.configuration;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.when;

import javax.sql.DataSource;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.exception.UnsupportedProviderException;

@ExtendWith(MockitoExtension.class)
class DatabaseConfigTest {

    @Mock private ApplicationProperties.Datasource datasource;

    private DatabaseConfig databaseConfig;

    @BeforeEach
    void setUp() {
        databaseConfig = new DatabaseConfig(datasource);
    }

    @Test
    void configuredDatabaseRetainsExistingDataWithoutAnInstalledKey() throws Exception {
        String url = "jdbc:h2:mem:team-parity;DB_CLOSE_DELAY=-1";
        try (var connection = java.sql.DriverManager.getConnection(url, "sa", "");
                var statement = connection.createStatement()) {
            statement.execute("CREATE TABLE existing_users (name VARCHAR(40))");
            statement.execute("INSERT INTO existing_users VALUES ('existing-admin')");
        }
        when(datasource.isEnableCustomDatabase()).thenReturn(true);
        when(datasource.getCustomDatabaseUrl()).thenReturn(url);
        when(datasource.getUsername()).thenReturn("sa");
        when(datasource.getPassword()).thenReturn("");
        try (var pool = (com.zaxxer.hikari.HikariDataSource) databaseConfig.dataSource();
                var connection = pool.getConnection();
                var statement = connection.createStatement();
                var rows = statement.executeQuery("SELECT name FROM existing_users")) {
            assertTrue(rows.next());
            assertEquals("existing-admin", rows.getString(1));
        }
    }

    @Test
    void testDefaultConfigurationForDataSource() throws UnsupportedProviderException {
        when(datasource.isEnableCustomDatabase()).thenReturn(false);

        var result = databaseConfig.dataSource();

        assertInstanceOf(DataSource.class, result);
    }

    @Test
    void testCustomUrlForDataSource() throws UnsupportedProviderException {
        when(datasource.isEnableCustomDatabase()).thenReturn(true);
        when(datasource.getCustomDatabaseUrl()).thenReturn("jdbc:postgresql://mockUrl");
        when(datasource.getUsername()).thenReturn("test");
        when(datasource.getPassword()).thenReturn("pass");

        var result = databaseConfig.dataSource();

        assertEquals(
                "jdbc:postgresql://mockUrl",
                ((com.zaxxer.hikari.HikariDataSource) result).getJdbcUrl());
    }

    @Test
    void testCustomConfigurationForDataSource() throws UnsupportedProviderException {
        when(datasource.isEnableCustomDatabase()).thenReturn(true);
        when(datasource.getCustomDatabaseUrl()).thenReturn("");
        when(datasource.getType()).thenReturn("postgresql");
        when(datasource.getHostName()).thenReturn("test");
        when(datasource.getPort()).thenReturn(1234);
        when(datasource.getName()).thenReturn("test_db");
        when(datasource.getUsername()).thenReturn("test");
        when(datasource.getPassword()).thenReturn("pass");

        var result = databaseConfig.dataSource();

        assertInstanceOf(DataSource.class, result);
    }

    @ParameterizedTest(name = "Exception thrown when the DB type [{arguments}] is not supported")
    @ValueSource(strings = {"oracle", "mysql", "mongoDb"})
    void exceptionThrown_whenDBTypeIsUnsupported(String datasourceType) {
        when(datasource.isEnableCustomDatabase()).thenReturn(true);
        when(datasource.getCustomDatabaseUrl()).thenReturn("");
        when(datasource.getType()).thenReturn(datasourceType);

        assertThrows(UnsupportedProviderException.class, () -> databaseConfig.dataSource());
    }

    @Test
    void getDriverClassName_returnsH2Driver() throws Exception {
        var m = DatabaseConfig.class.getDeclaredMethod("getDriverClassName", String.class);
        m.setAccessible(true);
        String driver = (String) m.invoke(databaseConfig, "h2");
        assertEquals(org.springframework.boot.jdbc.DatabaseDriver.H2.getDriverClassName(), driver);
    }

    @Test
    void postgresUrl_driverAbsent_throwsNamingFlag() {
        when(datasource.isEnableCustomDatabase()).thenReturn(true);
        when(datasource.getCustomDatabaseUrl()).thenReturn("jdbc:postgresql://db:5432/app");

        try (var mocked =
                org.mockito.Mockito.mockStatic(
                        org.springframework.util.ClassUtils.class,
                        org.mockito.Mockito.CALLS_REAL_METHODS)) {
            mocked.when(
                            () ->
                                    org.springframework.util.ClassUtils.isPresent(
                                            org.mockito.ArgumentMatchers.eq(
                                                    "org.postgresql.Driver"),
                                            org.mockito.ArgumentMatchers.any()))
                    .thenReturn(false);

            var ex = assertThrows(IllegalStateException.class, databaseConfig::dataSource);
            assertTrue(ex.getMessage().contains("INCLUDE_POSTGRES_DRIVER"));
        }
    }

    @Test
    void postgresType_driverAbsent_throwsNamingFlag() {
        when(datasource.isEnableCustomDatabase()).thenReturn(true);
        when(datasource.getCustomDatabaseUrl()).thenReturn("");
        when(datasource.getType()).thenReturn("postgresql");
        when(datasource.getHostName()).thenReturn("db");
        when(datasource.getPort()).thenReturn(5432);
        when(datasource.getName()).thenReturn("app");

        try (var mocked =
                org.mockito.Mockito.mockStatic(
                        org.springframework.util.ClassUtils.class,
                        org.mockito.Mockito.CALLS_REAL_METHODS)) {
            mocked.when(
                            () ->
                                    org.springframework.util.ClassUtils.isPresent(
                                            org.mockito.ArgumentMatchers.eq(
                                                    "org.postgresql.Driver"),
                                            org.mockito.ArgumentMatchers.any()))
                    .thenReturn(false);

            var ex = assertThrows(IllegalStateException.class, databaseConfig::dataSource);
            assertTrue(ex.getMessage().contains("INCLUDE_POSTGRES_DRIVER"));
        }
    }

    @Test
    void customH2_driverAbsent_stillBuilds() throws Exception {
        when(datasource.isEnableCustomDatabase()).thenReturn(true);
        when(datasource.getCustomDatabaseUrl()).thenReturn("jdbc:h2:mem:guard;DB_CLOSE_DELAY=-1");
        when(datasource.getUsername()).thenReturn("sa");
        when(datasource.getPassword()).thenReturn("");

        try (var mocked =
                org.mockito.Mockito.mockStatic(
                        org.springframework.util.ClassUtils.class,
                        org.mockito.Mockito.CALLS_REAL_METHODS)) {
            mocked.when(
                            () ->
                                    org.springframework.util.ClassUtils.isPresent(
                                            org.mockito.ArgumentMatchers.eq(
                                                    "org.postgresql.Driver"),
                                            org.mockito.ArgumentMatchers.any()))
                    .thenReturn(false);

            var result = databaseConfig.dataSource();
            assertInstanceOf(DataSource.class, result);
            ((com.zaxxer.hikari.HikariDataSource) result).close();
        }
    }

    @Test
    void defaultConfig_typePostgresql_driverAbsent_stillBuildsH2() throws Exception {
        when(datasource.isEnableCustomDatabase()).thenReturn(false);
        // Lenient: the default path must never consult the type (template ships postgresql).
        org.mockito.Mockito.lenient().when(datasource.getType()).thenReturn("postgresql");

        try (var mocked =
                org.mockito.Mockito.mockStatic(
                        org.springframework.util.ClassUtils.class,
                        org.mockito.Mockito.CALLS_REAL_METHODS)) {
            mocked.when(
                            () ->
                                    org.springframework.util.ClassUtils.isPresent(
                                            org.mockito.ArgumentMatchers.eq(
                                                    "org.postgresql.Driver"),
                                            org.mockito.ArgumentMatchers.any()))
                    .thenReturn(false);

            var result = databaseConfig.dataSource();
            assertInstanceOf(DataSource.class, result);
            ((com.zaxxer.hikari.HikariDataSource) result).close();
        }
    }
}
