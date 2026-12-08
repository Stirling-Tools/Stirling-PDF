package stirling.software.common.io;

import java.io.IOException;
import java.io.InputStream;

/** Source of fresh input streams; {@link Resource} and multipart files both provide one. */
@FunctionalInterface
public interface InputStreamSource {

    InputStream getInputStream() throws IOException;
}
