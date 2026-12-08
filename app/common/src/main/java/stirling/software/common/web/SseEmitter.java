package stirling.software.common.web;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;

import org.jboss.resteasy.reactive.server.jaxrs.OutboundSseEventImpl;

import io.smallrye.mutiny.Multi;
import io.smallrye.mutiny.operators.multi.processors.UnicastProcessor;

import jakarta.ws.rs.sse.OutboundSseEvent;

/**
 * Spring-style SSE emitter over a Mutiny stream. Controllers return {@link #toMulti()} from a
 * {@code @Produces(SERVER_SENT_EVENTS)} method; events sent before subscription are buffered.
 */
public class SseEmitter {

    private static final ScheduledExecutorService TIMER =
            Executors.newSingleThreadScheduledExecutor(
                    Thread.ofPlatform().daemon().name("sse-timeout").factory());

    private final UnicastProcessor<OutboundSseEvent> processor = UnicastProcessor.create();
    private final List<Runnable> timeoutCallbacks = new ArrayList<>();
    private final List<Runnable> completionCallbacks = new ArrayList<>();
    private final List<Consumer<Throwable>> errorCallbacks = new ArrayList<>();
    private final Long timeoutMs;
    private ScheduledFuture<?> timeoutTask;
    private boolean done;

    public SseEmitter() {
        this(null);
    }

    public SseEmitter(Long timeoutMs) {
        this.timeoutMs = timeoutMs;
    }

    public Multi<OutboundSseEvent> toMulti() {
        if (timeoutMs != null && timeoutMs > 0) {
            timeoutTask = TIMER.schedule(this::fireTimeout, timeoutMs, TimeUnit.MILLISECONDS);
        }
        return processor
                .onTermination()
                .invoke(this::fireCompletion)
                .onCancellation()
                .invoke(this::markDone);
    }

    public static SseEventBuilder event() {
        return new SseEventBuilder();
    }

    public synchronized void send(SseEventBuilder builder) throws IOException {
        if (done) {
            throw new IOException("SSE emitter already completed");
        }
        processor.onNext(builder.build());
    }

    public void send(Object data) throws IOException {
        send(event().data(data));
    }

    public synchronized void complete() {
        if (!done) {
            done = true;
            cancelTimeout();
            processor.onComplete();
        }
    }

    public synchronized void completeWithError(Throwable error) {
        if (!done) {
            done = true;
            cancelTimeout();
            errorCallbacks.forEach(c -> c.accept(error));
            processor.onError(error);
        }
    }

    public synchronized void onTimeout(Runnable callback) {
        timeoutCallbacks.add(callback);
    }

    public synchronized void onCompletion(Runnable callback) {
        completionCallbacks.add(callback);
    }

    public synchronized void onError(Consumer<Throwable> callback) {
        errorCallbacks.add(callback);
    }

    public Long getTimeout() {
        return timeoutMs;
    }

    private void fireTimeout() {
        List<Runnable> callbacks;
        synchronized (this) {
            if (done) {
                return;
            }
            callbacks = List.copyOf(timeoutCallbacks);
        }
        callbacks.forEach(Runnable::run);
        complete();
    }

    private void fireCompletion() {
        List<Runnable> callbacks;
        synchronized (this) {
            done = true;
            cancelTimeout();
            callbacks = List.copyOf(completionCallbacks);
        }
        callbacks.forEach(Runnable::run);
    }

    private synchronized void markDone() {
        done = true;
        cancelTimeout();
    }

    private void cancelTimeout() {
        if (timeoutTask != null) {
            timeoutTask.cancel(false);
        }
    }

    /** Builder mirroring Spring's {@code SseEmitter.SseEventBuilder}. */
    public static final class SseEventBuilder {
        private final OutboundSseEventImpl.BuilderImpl delegate =
                new OutboundSseEventImpl.BuilderImpl();
        private boolean hasData;

        public SseEventBuilder name(String name) {
            delegate.name(name);
            return this;
        }

        public SseEventBuilder id(String id) {
            delegate.id(id);
            return this;
        }

        public SseEventBuilder comment(String comment) {
            delegate.comment(comment);
            return this;
        }

        public SseEventBuilder reconnectTime(long millis) {
            delegate.reconnectDelay(millis);
            return this;
        }

        public SseEventBuilder data(Object data) {
            return data(
                    data,
                    data instanceof String ? MediaType.TEXT_PLAIN : MediaType.APPLICATION_JSON);
        }

        public SseEventBuilder data(Object data, MediaType mediaType) {
            delegate.mediaType(jakarta.ws.rs.core.MediaType.valueOf(mediaType.toString()));
            delegate.data(data.getClass(), data);
            hasData = true;
            return this;
        }

        OutboundSseEvent build() {
            if (!hasData) {
                delegate.data(String.class, "");
            }
            return delegate.build();
        }
    }
}
