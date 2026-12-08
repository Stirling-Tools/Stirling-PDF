package stirling.software.proprietary.testsupport.jpa;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.extension.AfterAllCallback;
import org.junit.jupiter.api.extension.AfterEachCallback;
import org.junit.jupiter.api.extension.BeforeEachCallback;
import org.junit.jupiter.api.extension.ExtensionContext;
import org.junit.jupiter.api.extension.TestInstancePostProcessor;
import org.mockito.Mockito;

import jakarta.transaction.Status;
import jakarta.transaction.TransactionManager;
import jakarta.transaction.Transactional;

/** Drives {@link JpaTest}: builds the context, injects fields, wraps each test in a rollback. */
public class JpaTestExtension
        implements TestInstancePostProcessor,
                BeforeEachCallback,
                AfterEachCallback,
                AfterAllCallback {

    private static final ExtensionContext.Namespace NS =
            ExtensionContext.Namespace.create(JpaTestExtension.class);

    /** The context of the running test class, for tests that need to register or look up beans. */
    public static JpaTestContext context(ExtensionContext ctx) {
        return ctx.getRoot()
                .getStore(NS)
                .get(key(ctx.getRequiredTestClass()), JpaTestContext.class);
    }

    private static String key(Class<?> testClass) {
        return "ctx:" + outermost(testClass).getName();
    }

    private static Class<?> outermost(Class<?> c) {
        Class<?> cur = c;
        while (cur.getEnclosingClass() != null && !Modifier.isStatic(cur.getModifiers())) {
            cur = cur.getEnclosingClass();
        }
        return cur;
    }

    @Override
    public void postProcessTestInstance(Object testInstance, ExtensionContext ctx)
            throws Exception {
        Class<?> testClass = outermost(ctx.getRequiredTestClass());
        ExtensionContext.Store store = ctx.getRoot().getStore(NS);
        JpaTestContext context = store.get(key(testClass), JpaTestContext.class);
        if (context == null) {
            context = build(testClass);
            store.put(key(testClass), context);
            store.put("mocks:" + testClass.getName(), new LinkedHashMap<Class<?>, Object>());
        }
        @SuppressWarnings("unchecked")
        Map<Class<?>, Object> mocks = store.get("mocks:" + testClass.getName(), Map.class);
        for (Class<?> c = testInstance.getClass(); c != Object.class; c = c.getSuperclass()) {
            for (Field f : c.getDeclaredFields()) {
                if (f.isAnnotationPresent(MockBean.class)) {
                    Object mock = mocks.computeIfAbsent(f.getType(), Mockito::mock);
                    context.register(f.getType(), mock);
                    f.setAccessible(true);
                    f.set(testInstance, mock);
                }
            }
        }
        context.injectFields(testInstance, testInstance.getClass());
    }

    private static JpaTestContext build(Class<?> testClass) throws Exception {
        JpaTest annotation = testClass.getAnnotation(JpaTest.class);
        Map<String, String> props = new LinkedHashMap<>();
        List<Class<?>> beans = new ArrayList<>();
        if (annotation != null) {
            for (String p : annotation.properties()) {
                int eq = p.indexOf('=');
                props.put(p.substring(0, eq).trim(), p.substring(eq + 1).trim());
            }
            beans.addAll(Arrays.asList(annotation.beans()));
        }
        for (Method m : testClass.getDeclaredMethods()) {
            if (m.isAnnotationPresent(JpaProperties.class)) {
                m.setAccessible(true);
                @SuppressWarnings("unchecked")
                Map<String, String> extra = (Map<String, String>) m.invoke(null);
                props.putAll(extra);
            }
        }
        JpaTestContext context =
                new JpaTestContext(
                        props.get("spring.datasource.url"),
                        props.get("spring.datasource.username"),
                        props.get("spring.datasource.password"),
                        props,
                        beans);
        // Static @Produces methods on the test class stand in for a Spring test config's @Beans
        for (Method m : testClass.getDeclaredMethods()) {
            if (m.isAnnotationPresent(jakarta.enterprise.inject.Produces.class)
                    && Modifier.isStatic(m.getModifiers())) {
                m.setAccessible(true);
                context.register(m.getReturnType(), m.invoke(null));
            }
        }
        if (annotation != null) {
            for (Class<?> observer : annotation.observers()) {
                context.addObserver(observer);
            }
        }
        return context;
    }

    @Override
    public void beforeEach(ExtensionContext ctx) throws Exception {
        if (!transactional(ctx)) {
            return;
        }
        TransactionManager tm = JtaEnvironment.tm();
        if (tm.getStatus() == Status.STATUS_NO_TRANSACTION) {
            tm.begin();
        }
    }

    @Override
    public void afterEach(ExtensionContext ctx) throws Exception {
        TransactionManager tm = JtaEnvironment.tm();
        if (tm.getStatus() != Status.STATUS_NO_TRANSACTION) {
            tm.rollback();
        }
        @SuppressWarnings("unchecked")
        Map<Class<?>, Object> mocks =
                ctx.getRoot()
                        .getStore(NS)
                        .get("mocks:" + outermost(ctx.getRequiredTestClass()).getName(), Map.class);
        if (mocks != null && !mocks.isEmpty()) {
            Mockito.reset(mocks.values().toArray());
        }
    }

    @Override
    public void afterAll(ExtensionContext ctx) {
        Class<?> testClass = ctx.getRequiredTestClass();
        if (outermost(testClass) != testClass) {
            return;
        }
        ExtensionContext.Store store = ctx.getRoot().getStore(NS);
        JpaTestContext context = store.remove(key(testClass), JpaTestContext.class);
        store.remove("mocks:" + testClass.getName());
        if (context != null) {
            context.close();
        }
    }

    private static boolean transactional(ExtensionContext ctx) {
        Transactional onMethod = ctx.getRequiredTestMethod().getAnnotation(Transactional.class);
        if (onMethod != null) {
            return propagates(onMethod);
        }
        // Like Spring's listener: resolved against the declaring class, so inherited plain tests
        // run without the per-test transaction.
        for (Class<?> c = ctx.getRequiredTestMethod().getDeclaringClass();
                c != null;
                c = Modifier.isStatic(c.getModifiers()) ? null : c.getEnclosingClass()) {
            Transactional onClass = c.getAnnotation(Transactional.class);
            if (onClass != null) {
                return propagates(onClass);
            }
            if (c.isAnnotationPresent(JpaTest.class)) {
                return true;
            }
        }
        return false;
    }

    private static boolean propagates(Transactional t) {
        return t.value() != Transactional.TxType.NOT_SUPPORTED
                && t.value() != Transactional.TxType.NEVER;
    }
}
