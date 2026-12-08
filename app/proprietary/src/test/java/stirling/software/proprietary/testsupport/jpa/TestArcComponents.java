package stirling.software.proprietary.testsupport.jpa;

import java.lang.reflect.Type;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Supplier;

import io.quarkus.arc.Components;
import io.quarkus.arc.ComponentsProvider;
import io.quarkus.arc.CurrentContextFactory;
import io.quarkus.arc.InjectableBean;

import jakarta.enterprise.context.spi.CreationalContext;
import jakarta.transaction.TransactionManager;
import jakarta.transaction.TransactionSynchronizationRegistry;
import jakarta.transaction.UserTransaction;

/**
 * Hand-registered ArC beans for the JTA services main's data shim looks up through {@code
 * Arc.container()}; the module has no ArC build step, so nothing else is in the container.
 */
public class TestArcComponents implements ComponentsProvider {

    private static final Map<Class<?>, Supplier<?>> EXTRA = new ConcurrentHashMap<>();

    /** Adds a bean resolvable through {@code Arc.container().instance(type)}; call before init. */
    public static <T> void register(Class<T> type, Supplier<? extends T> supplier) {
        EXTRA.put(type, supplier);
    }

    @Override
    public Components getComponents(CurrentContextFactory currentContextFactory) {
        List<InjectableBean<?>> beans =
                new java.util.ArrayList<>(
                        List.of(
                                new SimpleBean<>(TransactionManager.class, JtaEnvironment::tm),
                                new SimpleBean<>(
                                        TransactionSynchronizationRegistry.class,
                                        JtaEnvironment::tsr),
                                new SimpleBean<>(
                                        UserTransaction.class,
                                        com.arjuna.ats.jta.UserTransaction::userTransaction)));
        EXTRA.forEach((type, supplier) -> beans.add(simple(type, supplier)));
        return new Components(
                beans,
                List.of(),
                List.of(),
                Set.of(),
                Map.of(),
                Map.of(),
                List::of,
                Set.of(
                        "jakarta.enterprise.inject.Any",
                        "jakarta.enterprise.inject.Default",
                        "jakarta.inject.Named",
                        "jakarta.enterprise.context.Initialized",
                        "jakarta.enterprise.context.BeforeDestroyed",
                        "jakarta.enterprise.context.Destroyed",
                        "jakarta.enterprise.inject.Intercepted"),
                Map.of(),
                Map.of());
    }

    @SuppressWarnings({"unchecked", "rawtypes"})
    private static InjectableBean<?> simple(Class<?> type, Supplier<?> supplier) {
        return new SimpleBean(type, supplier);
    }

    private static final class SimpleBean<T> implements InjectableBean<T> {
        private final Class<T> type;
        private final Supplier<? extends T> supplier;

        SimpleBean(Class<T> type, Supplier<? extends T> supplier) {
            this.type = type;
            this.supplier = supplier;
        }

        @Override
        public String getIdentifier() {
            return "test_" + type.getName();
        }

        @Override
        public Set<Type> getTypes() {
            return Set.of(type, Object.class);
        }

        @Override
        public Class<?> getBeanClass() {
            return type;
        }

        @Override
        public T create(CreationalContext<T> creationalContext) {
            return supplier.get();
        }

        @Override
        public T get(CreationalContext<T> creationalContext) {
            return supplier.get();
        }
    }
}
