package stirling.software.common.util;

import java.lang.annotation.Annotation;
import java.util.Collections;
import java.util.Comparator;
import java.util.Iterator;
import java.util.function.Consumer;
import java.util.function.Supplier;
import java.util.stream.Stream;

import jakarta.enterprise.inject.Instance;
import jakarta.enterprise.inject.UnsatisfiedResolutionException;
import jakarta.enterprise.util.TypeLiteral;

import stirling.software.common.annotations.Ordered;
import stirling.software.common.configuration.Conditions;

/** Optional-bean helpers; a bean switched off by its runtime condition counts as absent. */
public final class Beans {

    private Beans() {}

    public static <T> T getIfAvailable(Instance<T> instance) {
        if (instance == null || !instance.isResolvable()) {
            return null;
        }
        Instance.Handle<T> handle = instance.getHandle();
        if (!Conditions.isActive(handle.getBean().getBeanClass())) {
            return null;
        }
        return handle.get();
    }

    public static <T> T getIfAvailable(Instance<T> instance, Supplier<T> fallback) {
        T value = getIfAvailable(instance);
        return value != null ? value : fallback.get();
    }

    public static <T> void ifAvailable(Instance<T> instance, Consumer<T> consumer) {
        T value = getIfAvailable(instance);
        if (value != null) {
            consumer.accept(value);
        }
    }

    /** Spring's {@code ObjectProvider.orderedStream()}: active beans sorted by {@link Ordered}. */
    public static <T> Stream<T> orderedStream(Instance<T> instance) {
        return instance.handlesStream()
                .filter(h -> Conditions.isActive(h.getBean().getBeanClass()))
                .map(Instance.Handle::get)
                .sorted(Comparator.comparingInt(Ordered::of));
    }

    /** An {@link Instance} with no beans, for code built outside CDI (tests, fallbacks). */
    public static <T> Instance<T> empty() {
        return new Instance<>() {
            @Override
            public Instance<T> select(Annotation... qualifiers) {
                return this;
            }

            @Override
            public <U extends T> Instance<U> select(Class<U> type, Annotation... qualifiers) {
                return empty();
            }

            @Override
            public <U extends T> Instance<U> select(TypeLiteral<U> type, Annotation... qualifiers) {
                return empty();
            }

            @Override
            public boolean isUnsatisfied() {
                return true;
            }

            @Override
            public boolean isAmbiguous() {
                return false;
            }

            @Override
            public void destroy(T instance) {}

            @Override
            public Handle<T> getHandle() {
                throw new UnsatisfiedResolutionException("No bean");
            }

            @Override
            public Iterable<? extends Handle<T>> handles() {
                return Collections.emptyList();
            }

            @Override
            public Iterator<T> iterator() {
                return Collections.emptyIterator();
            }

            @Override
            public T get() {
                throw new UnsatisfiedResolutionException("No bean");
            }
        };
    }
}
