package stirling.software.proprietary.testsupport.jpa;

import java.lang.annotation.Annotation;
import java.util.Iterator;
import java.util.List;
import java.util.function.Supplier;

import jakarta.enterprise.inject.Instance;
import jakarta.enterprise.util.TypeLiteral;

/** Single-bean {@link Instance} backed by a supplier. */
public final class TestInstance<T> implements Instance<T> {

    private final Class<T> type;
    private final Supplier<T> supplier;

    private TestInstance(Class<T> type, Supplier<T> supplier) {
        this.type = type;
        this.supplier = supplier;
    }

    public static <T> TestInstance<T> of(Class<T> type, Supplier<T> supplier) {
        return new TestInstance<>(type, supplier);
    }

    @Override
    public T get() {
        return supplier.get();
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
        try {
            supplier.get();
            return false;
        } catch (IllegalStateException e) {
            return true;
        }
    }

    @Override
    public boolean isAmbiguous() {
        return false;
    }

    @Override
    public void destroy(T instance) {}

    @Override
    public Handle<T> getHandle() {
        return stirling.software.proprietary.testsupport.forkc.TestBeans.instance(type, get())
                .getHandle();
    }

    @Override
    public Iterable<? extends Handle<T>> handles() {
        return List.of(getHandle());
    }

    @Override
    public Iterator<T> iterator() {
        return List.of(get()).iterator();
    }
}
