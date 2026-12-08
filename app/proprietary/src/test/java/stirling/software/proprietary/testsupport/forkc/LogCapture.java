package stirling.software.proprietary.testsupport.forkc;

import java.lang.reflect.Method;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.logging.Handler;
import java.util.logging.LogRecord;
import java.util.logging.Logger;

/**
 * Captures one logger's records through JUL (JBoss LogManager backs it), like logback's
 * ListAppender.
 */
public final class LogCapture extends Handler implements AutoCloseable {

    public enum Level {
        TRACE,
        DEBUG,
        INFO,
        WARN,
        ERROR;

        public boolean isGreaterOrEqual(Level other) {
            return ordinal() >= other.ordinal();
        }

        static Level of(java.util.logging.Level level) {
            int v = level.intValue();
            if (v >= 1000) {
                return ERROR;
            }
            if (v >= 900) {
                return WARN;
            }
            if (v >= 800) {
                return INFO;
            }
            return v >= 500 ? DEBUG : TRACE;
        }

        java.util.logging.Level jul() {
            return switch (this) {
                case TRACE -> java.util.logging.Level.FINEST;
                case DEBUG -> java.util.logging.Level.FINE;
                case INFO -> java.util.logging.Level.INFO;
                case WARN -> java.util.logging.Level.WARNING;
                case ERROR -> java.util.logging.Level.SEVERE;
            };
        }
    }

    public record Event(Level level, String formattedMessage, Throwable thrown) {
        public Level getLevel() {
            return level;
        }

        public String getFormattedMessage() {
            return formattedMessage;
        }

        public Throwable getThrowable() {
            return thrown;
        }
    }

    public final List<Event> list = new CopyOnWriteArrayList<>();
    private final Logger logger;
    private final java.util.logging.Level previous;

    private LogCapture(Logger logger, Level level) {
        this.logger = logger;
        this.previous = logger.getLevel();
        setLevel(java.util.logging.Level.ALL);
        if (level != null) {
            logger.setLevel(level.jul());
        }
        logger.addHandler(this);
    }

    /** Attaches to the logger named after {@code type}; {@code level} null keeps its level. */
    public static LogCapture attach(Class<?> type, Level level) {
        return new LogCapture(Logger.getLogger(type.getName()), level);
    }

    public static LogCapture attach(Class<?> type) {
        return attach(type, null);
    }

    public void detach() {
        logger.removeHandler(this);
        logger.setLevel(previous);
    }

    @Override
    public void publish(LogRecord record) {
        list.add(new Event(Level.of(record.getLevel()), format(record), record.getThrown()));
    }

    private static String format(LogRecord record) {
        try {
            Method m = record.getClass().getMethod("getFormattedMessage");
            Object v = m.invoke(record);
            if (v != null) {
                return v.toString();
            }
        } catch (ReflectiveOperationException ignored) {
            // plain JUL record
        }
        return new java.util.logging.SimpleFormatter().formatMessage(record);
    }

    @Override
    public void flush() {}

    @Override
    public void close() {
        detach();
    }
}
