package stirling.software.proprietary.testsupport.jpa;

import java.lang.annotation.Annotation;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Parameter;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.Supplier;

import jakarta.enterprise.event.Event;
import jakarta.enterprise.event.NotificationOptions;
import jakarta.enterprise.event.Observes;
import jakarta.enterprise.event.TransactionPhase;
import jakarta.enterprise.util.TypeLiteral;
import jakarta.transaction.Status;
import jakarta.transaction.Synchronization;
import jakarta.transaction.SystemException;

/**
 * {@link Event} delivering synchronously to registered observer beans, honouring transactional
 * observer phases against the JTA transaction as ArC does.
 */
public final class TestEvent implements Event<Object> {

    private final List<Supplier<Object>> observers = new CopyOnWriteArrayList<>();

    public void addObserver(Supplier<Object> bean) {
        observers.add(bean);
    }

    @Override
    public void fire(Object event) {
        for (Supplier<Object> supplier : observers) {
            Object bean = supplier.get();
            for (Class<?> c = bean.getClass();
                    c != null && c != Object.class;
                    c = c.getSuperclass()) {
                for (Method m : c.getDeclaredMethods()) {
                    if (m.getParameterCount() == 1) {
                        Parameter p = m.getParameters()[0];
                        Observes observes = p.getAnnotation(Observes.class);
                        if (observes != null && p.getType().isInstance(event)) {
                            deliver(bean, m, event, observes.during());
                        }
                    }
                }
            }
        }
    }

    private static void deliver(Object bean, Method m, Object event, TransactionPhase phase) {
        boolean active;
        try {
            int status = JtaEnvironment.tm().getStatus();
            active = status == Status.STATUS_ACTIVE || status == Status.STATUS_MARKED_ROLLBACK;
        } catch (SystemException e) {
            active = false;
        }
        if (phase == TransactionPhase.IN_PROGRESS || !active) {
            invoke(bean, m, event);
            return;
        }
        JtaEnvironment.tsr()
                .registerInterposedSynchronization(
                        new Synchronization() {
                            @Override
                            public void beforeCompletion() {
                                if (phase == TransactionPhase.BEFORE_COMPLETION) {
                                    invoke(bean, m, event);
                                }
                            }

                            @Override
                            public void afterCompletion(int status) {
                                boolean committed = status == Status.STATUS_COMMITTED;
                                if (phase == TransactionPhase.AFTER_COMPLETION
                                        || (phase == TransactionPhase.AFTER_SUCCESS && committed)
                                        || (phase == TransactionPhase.AFTER_FAILURE
                                                && !committed)) {
                                    invoke(bean, m, event);
                                }
                            }
                        });
    }

    private static void invoke(Object bean, Method m, Object event) {
        try {
            m.setAccessible(true);
            m.invoke(bean, event);
        } catch (InvocationTargetException e) {
            if (e.getCause() instanceof RuntimeException re) {
                throw re;
            }
            throw new IllegalStateException(e.getCause());
        } catch (IllegalAccessException e) {
            throw new IllegalStateException(e);
        }
    }

    @Override
    public <U> CompletionStage<U> fireAsync(U event) {
        fire(event);
        return CompletableFuture.completedFuture(event);
    }

    @Override
    public <U> CompletionStage<U> fireAsync(U event, NotificationOptions options) {
        return fireAsync(event);
    }

    @Override
    public Event<Object> select(Annotation... qualifiers) {
        return this;
    }

    @Override
    @SuppressWarnings("unchecked")
    public <U> Event<U> select(Class<U> subtype, Annotation... qualifiers) {
        return (Event<U>) (Event<?>) this;
    }

    @Override
    @SuppressWarnings("unchecked")
    public <U> Event<U> select(TypeLiteral<U> subtype, Annotation... qualifiers) {
        return (Event<U>) (Event<?>) this;
    }
}
