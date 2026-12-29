package stirling.software.common.util;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;

/**
 * Tracks {@link AutoCloseable} resources whose ownership will be transferred to a streaming
 * response on the happy path, closing them in reverse acquisition order if the scope exits before
 * {@link #transfer(Object)} or {@link #release()} is called.
 */
public final class CloseableScope implements AutoCloseable {

    private final List<AutoCloseable> resources = new ArrayList<>(4);

    /** Registers {@code resource} for cleanup until transferred and returns it for inline use. */
    public <T extends AutoCloseable> T own(T resource) {
        if (resource != null) {
            resources.add(resource);
        }
        return resource;
    }

    /** Registers a cleanup callback to run on rollback or transfer. */
    public void onClose(AutoCloseable cleanup) {
        if (cleanup != null) {
            resources.add(cleanup);
        }
    }

    /**
     * Releases all tracked resources in reverse (LIFO) order so the caller can hand them to a
     * streaming response's cleanup hook.
     */
    public AutoCloseable[] release() {
        AutoCloseable[] transferred = new AutoCloseable[resources.size()];
        for (int i = 0; i < transferred.length; i++) {
            transferred[i] = resources.get(transferred.length - 1 - i);
        }
        resources.clear();
        return transferred;
    }

    /**
     * Releases all tracked resources except {@code excluded} in LIFO order, for APIs such as {@link
     * WebResponseUtils#streamingPdfToWebResponse} that already register the primary document.
     */
    public AutoCloseable[] releaseExcluding(AutoCloseable excluded) {
        List<AutoCloseable> kept = new ArrayList<>(resources.size());
        for (int i = resources.size() - 1; i >= 0; i--) {
            AutoCloseable resource = resources.get(i);
            if (resource != excluded) {
                kept.add(resource);
            }
        }
        resources.clear();
        return kept.toArray(AutoCloseable[]::new);
    }

    /** Marks all tracked resources as transferred and returns {@code value} unchanged. */
    public <R> R transfer(R value) {
        resources.clear();
        return value;
    }

    @Override
    public void close() throws IOException {
        IOException primaryIo = null;
        RuntimeException primaryRuntime = null;
        for (int i = resources.size() - 1; i >= 0; i--) {
            try {
                resources.get(i).close();
            } catch (IOException e) {
                if (primaryIo == null) {
                    primaryIo = e;
                } else {
                    primaryIo.addSuppressed(e);
                }
            } catch (RuntimeException e) {
                if (primaryRuntime == null) {
                    primaryRuntime = e;
                } else {
                    primaryRuntime.addSuppressed(e);
                }
            } catch (Exception e) {
                IOException wrapped = new IOException("Failed closing owned resource", e);
                if (primaryIo == null) {
                    primaryIo = wrapped;
                } else {
                    primaryIo.addSuppressed(wrapped);
                }
            }
        }
        resources.clear();
        if (primaryIo != null) {
            if (primaryRuntime != null) {
                primaryIo.addSuppressed(primaryRuntime);
            }
            throw primaryIo;
        }
        if (primaryRuntime != null) {
            throw primaryRuntime;
        }
    }
}
