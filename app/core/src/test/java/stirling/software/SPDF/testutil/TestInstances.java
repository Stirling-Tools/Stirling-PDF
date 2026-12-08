package stirling.software.SPDF.testutil;

import java.lang.annotation.Annotation;
import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;

import jakarta.enterprise.inject.AmbiguousResolutionException;
import jakarta.enterprise.inject.Instance;
import jakarta.enterprise.inject.UnsatisfiedResolutionException;
import jakarta.enterprise.inject.spi.Bean;
import jakarta.enterprise.util.TypeLiteral;

import stirling.software.common.util.Beans;

/** Builds CDI {@link Instance} values around plain objects for tests that run outside CDI. */
public final class TestInstances {

    private TestInstances() {}

    /** An Instance resolving to {@code value}, or an empty one when {@code value} is null. */
    public static <T> Instance<T> of(T value) {
        return value == null ? Beans.empty() : new ListInstance<>(List.of(value));
    }

    @SafeVarargs
    public static <T> Instance<T> ofAll(T... values) {
        return new ListInstance<>(List.of(values));
    }

    private static final class ListInstance<T> implements Instance<T> {
        private final List<T> values;

        ListInstance(List<T> values) {
            this.values = values;
        }

        @Override
        public Instance<T> select(Annotation... qualifiers) {
            return this;
        }

        @Override
        @SuppressWarnings("unchecked")
        public <U extends T> Instance<U> select(Class<U> type, Annotation... qualifiers) {
            List<U> matching = new ArrayList<>();
            for (T v : values) {
                if (type.isInstance(v)) {
                    matching.add((U) v);
                }
            }
            return new ListInstance<>(matching);
        }

        @Override
        @SuppressWarnings("unchecked")
        public <U extends T> Instance<U> select(TypeLiteral<U> type, Annotation... qualifiers) {
            return (Instance<U>) this;
        }

        @Override
        public boolean isUnsatisfied() {
            return values.isEmpty();
        }

        @Override
        public boolean isAmbiguous() {
            return values.size() > 1;
        }

        @Override
        public void destroy(T instance) {}

        @Override
        public Handle<T> getHandle() {
            return handle(get());
        }

        @Override
        public Iterable<? extends Handle<T>> handles() {
            return values.stream().map(this::handle).toList();
        }

        @Override
        public Iterator<T> iterator() {
            return values.iterator();
        }

        @Override
        public T get() {
            if (values.isEmpty()) {
                throw new UnsatisfiedResolutionException("No bean");
            }
            if (values.size() > 1) {
                throw new AmbiguousResolutionException("Ambiguous");
            }
            return values.get(0);
        }

        @SuppressWarnings({"unchecked", "rawtypes"})
        private Handle<T> handle(T value) {
            // Plain proxy, not a Mockito mock, so strict-stubs tests never flag it
            Bean<T> bean =
                    (Bean<T>)
                            Proxy.newProxyInstance(
                                    Bean.class.getClassLoader(),
                                    new Class<?>[] {Bean.class},
                                    (proxy, m, args) ->
                                            switch (m.getName()) {
                                                case "getBeanClass" -> (Class) Object.class;
                                                case "hashCode" -> System.identityHashCode(proxy);
                                                case "equals" -> proxy == args[0];
                                                case "toString" -> "TestBean";
                                                default -> null;
                                            });
            return new Handle<>() {
                @Override
                public T get() {
                    return value;
                }

                @Override
                public Bean<T> getBean() {
                    return bean;
                }

                @Override
                public void destroy() {}

                @Override
                public void close() {}
            };
        }
    }
}
