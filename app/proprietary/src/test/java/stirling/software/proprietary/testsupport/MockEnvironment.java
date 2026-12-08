package stirling.software.proprietary.testsupport;

import java.util.LinkedHashMap;
import java.util.Map;

import stirling.software.common.configuration.Environment;

/** Map-backed {@link Environment} for tests (Spring's MockEnvironment equivalent). */
public class MockEnvironment extends Environment {

    private final Map<String, String> properties = new LinkedHashMap<>();
    private String[] activeProfiles = new String[0];

    public MockEnvironment setProperty(String key, String value) {
        properties.put(key, value);
        return this;
    }

    public MockEnvironment withProperty(String key, String value) {
        return setProperty(key, value);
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
