package stirling.software.proprietary.security.configuration;

import static org.junit.jupiter.api.Assertions.*;

import java.util.HashMap;
import java.util.Map;

import org.eclipse.microprofile.config.spi.ConfigSource;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import stirling.software.proprietary.data.support.ActivePersistenceUnit;
import stirling.software.proprietary.data.support.DatabaseConfigSource;
import stirling.software.proprietary.testsupport.ConfigSourceContexts;

/** Spring's DatabaseConfig DataSource bean became DatabaseConfigSource's datasource config. */
class DatabaseConfigTest {

    private final Map<String, String> settings = new HashMap<>();

    private ConfigSource resolve() {
        return ConfigSourceContexts.first(new DatabaseConfigSource(), settings);
    }

    private static String unit(ConfigSource source) {
        return source.getValue(ActivePersistenceUnit.UNIT_PROPERTY);
    }

    private static String ds(ConfigSource source, String suffix) {
        return source.getValue("quarkus.datasource.\"" + unit(source) + "\"." + suffix);
    }

    private void custom(String url, String user, String pass) {
        settings.put("system.datasource.enableCustomDatabase", "true");
        settings.put("system.datasource.customDatabaseUrl", url);
        settings.put("system.datasource.username", user);
        settings.put("system.datasource.password", pass);
    }

    @Test
    void configuredDatabaseRetainsExistingDataWithoutAnInstalledKey() throws Exception {
        String url = "jdbc:h2:mem:team-parity;DB_CLOSE_DELAY=-1";
        try (var connection = java.sql.DriverManager.getConnection(url, "sa", "");
                var statement = connection.createStatement()) {
            statement.execute("CREATE TABLE existing_users (name VARCHAR(40))");
            statement.execute("INSERT INTO existing_users VALUES ('existing-admin')");
        }
        custom(url, "sa", "");
        ConfigSource source = resolve();
        assertEquals(DatabaseConfigSource.H2, unit(source));
        try (var connection =
                        java.sql.DriverManager.getConnection(
                                ds(source, "jdbc.url"),
                                ds(source, "username"),
                                ds(source, "password"));
                var statement = connection.createStatement();
                var rows = statement.executeQuery("SELECT name FROM existing_users")) {
            assertTrue(rows.next());
            assertEquals("existing-admin", rows.getString(1));
        }
    }

    @Test
    void testDefaultConfigurationForDataSource() {
        settings.put("system.datasource.enableCustomDatabase", "false");

        ConfigSource source = resolve();

        assertEquals(DatabaseConfigSource.H2, unit(source));
        assertTrue(ds(source, "jdbc.url").startsWith("jdbc:h2:"));
    }

    @Test
    void testCustomUrlForDataSource() {
        custom("jdbc:postgresql://mockUrl", "test", "pass");

        ConfigSource source = resolve();

        assertEquals(DatabaseConfigSource.POSTGRESQL, unit(source));
        assertEquals("jdbc:postgresql://mockUrl", ds(source, "jdbc.url"));
        assertEquals("test", ds(source, "username"));
    }

    @Test
    void testCustomConfigurationForDataSource() {
        custom("", "test", "pass");
        settings.put("system.datasource.type", "postgresql");
        settings.put("system.datasource.hostName", "test");
        settings.put("system.datasource.port", "1234");
        settings.put("system.datasource.name", "test_db");

        ConfigSource source = resolve();

        assertEquals("jdbc:postgresql://test:1234/test_db", ds(source, "jdbc.url"));
        assertEquals("pass", ds(source, "password"));
    }

    @ParameterizedTest(name = "Exception thrown when the DB type [{arguments}] is not supported")
    @ValueSource(strings = {"oracle", "mysql", "mongoDb"})
    void exceptionThrown_whenDBTypeIsUnsupported(String datasourceType) {
        custom("", null, null);
        settings.remove("system.datasource.username");
        settings.remove("system.datasource.password");
        settings.put("system.datasource.type", datasourceType);

        assertThrows(IllegalStateException.class, this::resolve);
    }
}
