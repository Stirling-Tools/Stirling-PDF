package stirling.software.proprietary.testsupport.forkc;

import java.lang.annotation.Annotation;
import java.lang.reflect.Type;
import java.util.Iterator;
import java.util.List;
import java.util.Set;

import jakarta.enterprise.context.spi.CreationalContext;
import jakarta.enterprise.inject.Instance;
import jakarta.enterprise.inject.spi.Bean;
import jakarta.enterprise.inject.spi.InjectionPoint;
import jakarta.enterprise.util.TypeLiteral;

/** {@link Instance} holding one fixed bean, usable with {@code Beans.getIfAvailable}. */
public final class TestBeans {

    private TestBeans() {}

    public static <T> Instance<T> instance(Class<T> beanClass, T value) {
        return new Fixed<>(beanClass, value);
    }

    /** Makes a Mockito-mocked Instance resolve to {@code value} (ObjectProvider.getIfAvailable). */
    public static <T> void stubAvailable(Instance<T> mock, Class<T> beanClass, T value) {
        Instance<T> fixed = instance(beanClass, value);
        Instance.Handle<T> handle = fixed.getHandle();
        org.mockito.Mockito.lenient().when(mock.isResolvable()).thenReturn(true);
        org.mockito.Mockito.lenient().when(mock.isUnsatisfied()).thenReturn(false);
        org.mockito.Mockito.lenient().when(mock.getHandle()).thenReturn(handle);
        org.mockito.Mockito.lenient().when(mock.get()).thenReturn(value);
    }

    private record Fixed<T>(Class<T> beanClass, T value) implements Instance<T> {
        @Override
        public T get() {
            return value;
        }

        @Override
        public Instance<T> select(Annotation... qualifiers) {
            return this;
        }

        @Override
        @SuppressWarnings("unchecked")
        public <U extends T> Instance<U> select(Class<U> subtype, Annotation... qualifiers) {
            return (Instance<U>) this;
        }

        @Override
        @SuppressWarnings("unchecked")
        public <U extends T> Instance<U> select(TypeLiteral<U> subtype, Annotation... qualifiers) {
            return (Instance<U>) this;
        }

        @Override
        public boolean isUnsatisfied() {
            return false;
        }

        @Override
        public boolean isAmbiguous() {
            return false;
        }

        @Override
        public void destroy(T instance) {}

        @Override
        public Handle<T> getHandle() {
            Bean<T> bean = bean();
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

        @Override
        public Iterable<? extends Handle<T>> handles() {
            return List.of(getHandle());
        }

        @Override
        public Iterator<T> iterator() {
            return List.of(value).iterator();
        }

        private Bean<T> bean() {
            Class<T> type = beanClass;
            return new Bean<>() {
                @Override
                public Class<?> getBeanClass() {
                    return type;
                }

                @Override
                public Set<InjectionPoint> getInjectionPoints() {
                    return Set.of();
                }

                @Override
                public T create(CreationalContext<T> creationalContext) {
                    return value;
                }

                @Override
                public void destroy(T instance, CreationalContext<T> creationalContext) {}

                @Override
                public Set<Type> getTypes() {
                    return Set.of(type);
                }

                @Override
                public Set<Annotation> getQualifiers() {
                    return Set.of();
                }

                @Override
                public Class<? extends Annotation> getScope() {
                    return jakarta.enterprise.context.Dependent.class;
                }

                @Override
                public String getName() {
                    return null;
                }

                @Override
                public Set<Class<? extends Annotation>> getStereotypes() {
                    return Set.of();
                }

                @Override
                public boolean isAlternative() {
                    return false;
                }
            };
        }
    }
}
