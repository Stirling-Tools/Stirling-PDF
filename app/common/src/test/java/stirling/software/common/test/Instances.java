package stirling.software.common.test;

import java.lang.annotation.Annotation;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Iterator;
import java.util.List;

import jakarta.enterprise.inject.Instance;
import jakarta.enterprise.inject.UnsatisfiedResolutionException;
import jakarta.enterprise.inject.spi.Bean;
import jakarta.enterprise.util.TypeLiteral;

/** Fixed {@link Instance} for unit tests that construct CDI beans by hand. */
public final class Instances {

    private Instances() {}

    /** Instance resolving to {@code value}, or an empty one when it is null. */
    @SafeVarargs
    public static <T> Instance<T> of(T... values) {
        List<T> beans = new ArrayList<>();
        if (values != null) {
            Arrays.stream(values).filter(v -> v != null).forEach(beans::add);
        }
        return new ListInstance<>(beans);
    }

    public static <T> Instance<T> empty() {
        return new ListInstance<>(List.of());
    }

    private static final class ListInstance<T> implements Instance<T> {
        private final List<T> beans;

        ListInstance(List<T> beans) {
            this.beans = beans;
        }

        @Override
        public Instance<T> select(Annotation... qualifiers) {
            return this;
        }

        @Override
        @SuppressWarnings("unchecked")
        public <U extends T> Instance<U> select(Class<U> type, Annotation... qualifiers) {
            List<U> out = new ArrayList<>();
            beans.stream().filter(type::isInstance).forEach(b -> out.add((U) b));
            return new ListInstance<>(out);
        }

        @Override
        @SuppressWarnings("unchecked")
        public <U extends T> Instance<U> select(TypeLiteral<U> type, Annotation... qualifiers) {
            return (Instance<U>) this;
        }

        @Override
        public boolean isUnsatisfied() {
            return beans.isEmpty();
        }

        @Override
        public boolean isAmbiguous() {
            return beans.size() > 1;
        }

        @Override
        public void destroy(T instance) {}

        @Override
        public Handle<T> getHandle() {
            if (beans.size() != 1) {
                throw new UnsatisfiedResolutionException("Expected exactly one bean");
            }
            return handle(beans.get(0));
        }

        @Override
        public Iterable<? extends Handle<T>> handles() {
            return beans.stream().map(ListInstance::handle).toList();
        }

        @Override
        public Iterator<T> iterator() {
            return beans.iterator();
        }

        @Override
        public T get() {
            return getHandle().get();
        }

        @SuppressWarnings({"unchecked", "rawtypes"})
        private static <T> Handle<T> handle(T value) {
            // Bean class Object carries no conditions, so Beans.getIfAvailable treats it as active
            Bean bean =
                    (Bean)
                            java.lang.reflect.Proxy.newProxyInstance(
                                    Bean.class.getClassLoader(),
                                    new Class<?>[] {Bean.class},
                                    (p, m, a) ->
                                            m.getName().equals("getBeanClass")
                                                    ? Object.class
                                                    : null);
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
