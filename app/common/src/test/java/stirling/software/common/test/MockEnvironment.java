package stirling.software.common.test;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

import stirling.software.common.configuration.Environment;

/** Map-backed {@link Environment} for unit tests, like spring-test's MockEnvironment. */
public class MockEnvironment extends Environment {

    private final Map<String, String> properties = new ConcurrentHashMap<>();
    private String[] activeProfiles = new String[0];

    public MockEnvironment withProperty(String key, String value) {
        setProperty(key, value);
        return this;
    }

    public void setProperty(String key, String value) {
        properties.put(key, value);
    }

    public void setActiveProfiles(String... profiles) {
        activeProfiles = profiles.clone();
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
