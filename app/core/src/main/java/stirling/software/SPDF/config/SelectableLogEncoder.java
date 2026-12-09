package stirling.software.SPDF.config;

import java.nio.charset.StandardCharsets;
import java.util.Locale;

import org.springframework.boot.logging.logback.StructuredLogEncoder;
import org.springframework.core.env.Environment;

import ch.qos.logback.classic.encoder.PatternLayoutEncoder;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.encoder.Encoder;
import ch.qos.logback.core.encoder.EncoderBase;

/**
 * Writes either the configured text pattern or one ECS JSON object per line, chosen by the {@code
 * system.logFormat} setting ({@code text} or {@code json}).
 *
 * <p>Logback reads logback.xml once before Spring starts and again once Spring has its settings.
 * The first pass has no settings and always writes text; anything other than {@code json} also
 * writes text.
 */
public class SelectableLogEncoder extends EncoderBase<ILoggingEvent> {

    static final String FORMAT_PROPERTY = "system.logFormat";

    private String pattern;
    private Encoder<ILoggingEvent> delegate;

    public void setPattern(String pattern) {
        this.pattern = pattern;
    }

    @Override
    public void start() {
        delegate = isJsonRequested() ? jsonEncoder() : textEncoder();
        delegate.setContext(getContext());
        delegate.start();
        super.start();
    }

    @Override
    public void stop() {
        if (delegate != null) {
            delegate.stop();
        }
        super.stop();
    }

    @Override
    public byte[] headerBytes() {
        return delegate.headerBytes();
    }

    @Override
    public byte[] encode(ILoggingEvent event) {
        return delegate.encode(event);
    }

    @Override
    public byte[] footerBytes() {
        return delegate.footerBytes();
    }

    boolean writesJson() {
        return delegate instanceof StructuredLogEncoder;
    }

    private boolean isJsonRequested() {
        if (!(getContext().getObject(Environment.class.getName())
                instanceof Environment environment)) {
            return false;
        }
        String format = environment.getProperty(FORMAT_PROPERTY, "text");
        String normalised = format.trim().toLowerCase(Locale.ROOT);
        if (!normalised.equals("json") && !normalised.equals("text")) {
            addWarn("Unknown " + FORMAT_PROPERTY + " '" + format + "', writing text logs");
        }
        return normalised.equals("json");
    }

    private Encoder<ILoggingEvent> jsonEncoder() {
        StructuredLogEncoder encoder = new StructuredLogEncoder();
        encoder.setFormat("ecs");
        encoder.setCharset(StandardCharsets.UTF_8);
        return encoder;
    }

    private Encoder<ILoggingEvent> textEncoder() {
        PatternLayoutEncoder encoder = new PatternLayoutEncoder();
        encoder.setPattern(pattern);
        return encoder;
    }
}
