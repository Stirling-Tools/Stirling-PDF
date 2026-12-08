package stirling.software.saas.test;

import java.util.HashMap;
import java.util.Map;

import stirling.software.common.configuration.Environment;

/** In-memory Environment, like spring-test's MockEnvironment; no MicroProfile config needed. */
public class MockEnvironment extends Environment {

    private final Map<String, String> properties = new HashMap<>();
    private String[] activeProfiles = new String[0];

    public MockEnvironment setProperty(String key, String value) {
        properties.put(key, value);
        return this;
    }

    public MockEnvironment withProperty(String key, String value) {
        return setProperty(key, value);
    }

    public void setActiveProfiles(String... profiles) {
        this.activeProfiles = profiles.clone();
    }

    @Override
    public String getProperty(String key) {
        return properties.get(key);
    }

    @Override
    public String[] getActiveProfiles() {
        return activeProfiles.clone();
    }
}
