package org.apache.logging.log4j.spi;

import java.io.IOException;

public interface LoggerAdapter<T> {
    T getLogger(String name);

    void close() throws IOException;
}
