package stirling.software.common.io;

import java.io.IOException;

/**
 * Resolves {@code classpath*:} / {@code file:} patterns; see {@link ResourceLoader#getResources}.
 */
@jakarta.enterprise.inject.Vetoed
public class PathMatchingResourcePatternResolver extends ResourceLoader {

    public PathMatchingResourcePatternResolver() {}

    @Override
    public Resource[] getResources(String locationPattern) throws IOException {
        return super.getResources(locationPattern);
    }
}
