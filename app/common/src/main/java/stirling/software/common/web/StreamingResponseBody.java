package stirling.software.common.web;

import java.io.IOException;
import java.io.OutputStream;

/** Response body written straight to the client stream. */
@FunctionalInterface
public interface StreamingResponseBody {
    void writeTo(OutputStream outputStream) throws IOException;
}
