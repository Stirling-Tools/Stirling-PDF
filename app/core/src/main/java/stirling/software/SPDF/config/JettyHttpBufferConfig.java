package stirling.software.SPDF.config;

import org.eclipse.jetty.server.ConnectionFactory;
import org.eclipse.jetty.server.Connector;
import org.eclipse.jetty.server.HttpConfiguration;
import org.eclipse.jetty.server.HttpConnectionFactory;
import org.springframework.boot.jetty.JettyServerCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * Uses larger HTTP socket buffers so request bodies and streamed responses move in far fewer write
 * syscalls. The default 16 KiB chunks split a 50 MiB transfer into thousands of writes.
 */
@Configuration
public class JettyHttpBufferConfig {

    static final int HTTP_BUFFER_BYTES = 512 * 1024;

    @Bean
    public JettyServerCustomizer enlargeHttpBuffers() {
        return server -> {
            for (Connector connector : server.getConnectors()) {
                for (ConnectionFactory factory : connector.getConnectionFactories()) {
                    if (factory instanceof HttpConnectionFactory http) {
                        HttpConfiguration config = http.getHttpConfiguration();
                        config.setInputBufferSize(
                                Math.max(config.getInputBufferSize(), HTTP_BUFFER_BYTES));
                        config.setOutputBufferSize(
                                Math.max(config.getOutputBufferSize(), HTTP_BUFFER_BYTES));
                        config.setOutputAggregationSize(
                                Math.max(config.getOutputAggregationSize(), HTTP_BUFFER_BYTES));
                        http.setInputBufferSize(config.getInputBufferSize());
                    }
                }
            }
        };
    }
}
