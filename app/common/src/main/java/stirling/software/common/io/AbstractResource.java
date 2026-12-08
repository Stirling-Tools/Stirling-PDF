package stirling.software.common.io;

import java.io.IOException;
import java.io.InputStream;

/** Base for custom {@link Resource}s: exists() probes the stream, description is the class name. */
public abstract class AbstractResource implements Resource {

    @Override
    public boolean exists() {
        try (InputStream in = getInputStream()) {
            return true;
        } catch (IOException | RuntimeException e) {
            return false;
        }
    }

    @Override
    public String getFilename() {
        return null;
    }

    @Override
    public String getDescription() {
        return getClass().getSimpleName();
    }

    @Override
    public String toString() {
        return getDescription();
    }
}
