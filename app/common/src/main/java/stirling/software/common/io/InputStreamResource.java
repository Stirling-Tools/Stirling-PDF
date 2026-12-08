package stirling.software.common.io;

import java.io.InputStream;

/** Wraps an already-open stream; {@link #getInputStream()} may be called once. */
public class InputStreamResource implements Resource {

    private final InputStream inputStream;
    private final String description;
    private boolean read;

    public InputStreamResource(InputStream inputStream) {
        this(inputStream, "resource loaded through InputStream");
    }

    public InputStreamResource(InputStream inputStream, String description) {
        if (inputStream == null) {
            throw new IllegalArgumentException("InputStream must not be null");
        }
        this.inputStream = inputStream;
        this.description = description;
    }

    @Override
    public synchronized InputStream getInputStream() {
        if (read) {
            throw new IllegalStateException(
                    "InputStream has already been read - do not use InputStreamResource if a stream"
                            + " needs to be read multiple times");
        }
        read = true;
        return inputStream;
    }

    @Override
    public boolean exists() {
        return true;
    }

    @Override
    public boolean isOpen() {
        return true;
    }

    @Override
    public String getFilename() {
        return null;
    }

    @Override
    public String getDescription() {
        return "InputStream resource [" + description + "]";
    }
}
