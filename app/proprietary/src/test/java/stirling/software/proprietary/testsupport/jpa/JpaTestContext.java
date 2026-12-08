package stirling.software.proprietary.testsupport.jpa;

import java.io.File;
import java.lang.annotation.Annotation;
import java.lang.reflect.Constructor;
import java.lang.reflect.Field;
import java.lang.reflect.InvocationHandler;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.lang.reflect.ParameterizedType;
import java.lang.reflect.Proxy;
import java.lang.reflect.Type;
import java.net.URISyntaxException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.Stream;

import javax.sql.DataSource;

import org.eclipse.microprofile.config.inject.ConfigProperty;
import org.hibernate.Session;
import org.hibernate.SessionFactory;
import org.hibernate.boot.model.naming.CamelCaseToUnderscoresNamingStrategy;
import org.hibernate.engine.transaction.jta.platform.internal.NarayanaJtaPlatform;
import org.hibernate.jpa.HibernatePersistenceConfiguration;

import io.agroal.api.AgroalDataSource;
import io.agroal.api.configuration.supplier.AgroalDataSourceConfigurationSupplier;
import io.agroal.api.security.NamePrincipal;
import io.agroal.api.security.SimplePassword;
import io.agroal.narayana.NarayanaTransactionIntegration;

import jakarta.annotation.PostConstruct;
import jakarta.enterprise.event.Event;
import jakarta.inject.Inject;
import jakarta.persistence.Embeddable;
import jakarta.persistence.Entity;
import jakarta.persistence.EntityManager;
import jakarta.persistence.EntityManagerFactory;
import jakarta.persistence.MappedSuperclass;
import jakarta.persistence.PersistenceContext;
import jakarta.persistence.PersistenceUnit;
import jakarta.transaction.Status;
import jakarta.transaction.SystemException;
import jakarta.transaction.TransactionManager;
import jakarta.transaction.TransactionSynchronizationRegistry;

import stirling.software.proprietary.data.JdbcTemplate;
import stirling.software.proprietary.data.PlatformTransactionManager;
import stirling.software.proprietary.data.TransactionTemplate;
import stirling.software.proprietary.data.support.JtaPlatformTransactionManager;
import stirling.software.proprietary.data.support.RepositoryBase;
import stirling.software.proprietary.data.support.SpringImplicitNamingStrategy;
import stirling.software.proprietary.security.model.User;

/** One database, persistence unit and bean registry for a test class. */
public final class JpaTestContext implements AutoCloseable {

    private static final AtomicInteger DB_COUNTER = new AtomicInteger();
    private static volatile List<Class<?>> entityClasses;

    private final Map<String, String> properties;
    private final List<Class<?>> beanClasses;
    private final Map<Class<?>, Object> beans = new LinkedHashMap<>();
    private final AgroalDataSource dataSource;
    private final SessionFactory sessionFactory;
    private final EntityManager entityManager;

    public JpaTestContext(
            String jdbcUrl,
            String user,
            String password,
            Map<String, String> props,
            List<Class<?>> beanClasses) {
        this.properties = props;
        this.beanClasses = beanClasses;
        JtaEnvironment.startArc();
        TransactionManager tm = JtaEnvironment.tm();
        TransactionSynchronizationRegistry tsr = JtaEnvironment.tsr();
        String url =
                jdbcUrl != null
                        ? jdbcUrl
                        : "jdbc:h2:mem:jpatest"
                                + DB_COUNTER.incrementAndGet()
                                + ";DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE";
        String u = user != null ? user : "sa";
        String p = password != null ? password : "";
        try {
            dataSource =
                    AgroalDataSource.from(
                            new AgroalDataSourceConfigurationSupplier()
                                    .connectionPoolConfiguration(
                                            pool ->
                                                    pool.maxSize(20)
                                                            .acquisitionTimeout(
                                                                    Duration.ofSeconds(30))
                                                            .transactionIntegration(
                                                                    new NarayanaTransactionIntegration(
                                                                            tm, tsr))
                                                            .connectionFactoryConfiguration(
                                                                    cf ->
                                                                            cf.jdbcUrl(url)
                                                                                    .principal(
                                                                                            new NamePrincipal(
                                                                                                    u))
                                                                                    .credential(
                                                                                            new SimplePassword(
                                                                                                    p)))));
        } catch (java.sql.SQLException e) {
            throw new IllegalStateException(e);
        }
        HibernatePersistenceConfiguration cfg = new HibernatePersistenceConfiguration("jpa-test");
        cfg.managedClasses(entities());
        cfg.property("jakarta.persistence.transactionType", "JTA");
        cfg.property("jakarta.persistence.jtaDataSource", dataSource);
        cfg.property("hibernate.transaction.jta.platform", new NarayanaJtaPlatform());
        cfg.property("hibernate.current_session_context_class", "jta");
        cfg.property(
                "hibernate.physical_naming_strategy", new CamelCaseToUnderscoresNamingStrategy());
        cfg.property("hibernate.implicit_naming_strategy", new SpringImplicitNamingStrategy());
        cfg.property("hibernate.hbm2ddl.auto", "create-drop");
        cfg.property("hibernate.default_batch_fetch_size", "100");
        cfg.property("hibernate.cache.use_second_level_cache", "false");
        cfg.property("hibernate.cache.use_query_cache", "false");
        cfg.property("hibernate.show_sql", "false");
        cfg.property("hibernate.accessor.strategy", "reflection");
        props.forEach(
                (k, v) -> {
                    String key = k.startsWith("spring.jpa.properties.") ? k.substring(22) : k;
                    if (key.startsWith("hibernate.") || key.startsWith("jakarta.persistence.")) {
                        cfg.property(key, v);
                    }
                });
        sessionFactory = cfg.createEntityManagerFactory();
        entityManager = sharedEntityManager(sessionFactory, tm);
        register(EntityManager.class, entityManager);
        register(Session.class, entityManager);
        register(EntityManagerFactory.class, sessionFactory);
        register(SessionFactory.class, sessionFactory);
        register(DataSource.class, dataSource);
        register(AgroalDataSource.class, dataSource);
        register(TransactionManager.class, tm);
        register(TransactionSynchronizationRegistry.class, tsr);
        PlatformTransactionManager ptm = new JtaPlatformTransactionManager(tm);
        register(PlatformTransactionManager.class, ptm);
        register(JtaPlatformTransactionManager.class, ptm);
        register(TransactionTemplate.class, new TransactionTemplate(ptm));
        register(JdbcTemplate.class, new JdbcTemplate(dataSource));
        register(TestEvent.class, events);
    }

    private final TestEvent events = new TestEvent();

    /** Delivers events fired on any injected {@code Event} to {@code type}'s observer methods. */
    public void addObserver(Class<?> type) {
        events.addObserver(() -> get(type));
    }

    public void register(Class<?> type, Object instance) {
        beans.put(type, instance);
    }

    public EntityManager entityManager() {
        return entityManager;
    }

    public SessionFactory sessionFactory() {
        return sessionFactory;
    }

    public DataSource dataSource() {
        return dataSource;
    }

    public Map<String, String> properties() {
        return properties;
    }

    /** Resolves (building on first use) the bean of {@code type}. */
    @SuppressWarnings("unchecked")
    public synchronized <T> T get(Class<T> type) {
        Object existing = beans.get(type);
        if (existing != null) {
            return (T) existing;
        }
        for (Map.Entry<Class<?>, Object> e : beans.entrySet()) {
            if (type.isAssignableFrom(e.getKey())) {
                return (T) e.getValue();
            }
        }
        Class<?> impl = implementationOf(type);
        Object instance = create(impl);
        beans.put(type, instance);
        if (impl != type) {
            beans.put(impl, instance);
        }
        return (T) instance;
    }

    private Class<?> implementationOf(Class<?> type) {
        if (!type.isInterface() && !Modifier.isAbstract(type.getModifiers())) {
            return type;
        }
        for (Class<?> c : beanClasses) {
            if (type.isAssignableFrom(c)) {
                return c;
            }
        }
        try {
            return Class.forName(type.getName() + "_DataImpl", false, type.getClassLoader());
        } catch (ClassNotFoundException e) {
            throw new IllegalStateException(
                    "No bean for "
                            + type.getName()
                            + "; register one or list it in @JpaTest(beans)");
        }
    }

    private Object create(Class<?> impl) {
        try {
            Constructor<?> ctor = constructor(impl);
            ctor.setAccessible(true);
            Object[] args = new Object[ctor.getParameterCount()];
            for (int i = 0; i < args.length; i++) {
                args[i] =
                        resolve(
                                ctor.getParameters()[i].getType(),
                                ctor.getParameters()[i].getParameterizedType(),
                                ctor.getParameters()[i].getAnnotations());
            }
            Object instance = ctor.newInstance(args);
            if (instance instanceof RepositoryBase<?, ?>) {
                Field em = RepositoryBase.class.getDeclaredField("entityManager");
                em.setAccessible(true);
                em.set(instance, entityManager);
            }
            injectFields(instance, impl);
            for (Class<?> c = impl; c != null && c != Object.class; c = c.getSuperclass()) {
                for (Method m : c.getDeclaredMethods()) {
                    if (m.isAnnotationPresent(PostConstruct.class) && m.getParameterCount() == 0) {
                        m.setAccessible(true);
                        m.invoke(instance);
                    }
                }
            }
            if (!(instance instanceof RepositoryBase<?, ?>) && TransactionalProxy.applies(impl)) {
                return TransactionalProxy.wrap(instance, JtaEnvironment.tm(), entityManager);
            }
            return instance;
        } catch (InvocationTargetException e) {
            throw new IllegalStateException("Creating " + impl.getName(), e.getCause());
        } catch (ReflectiveOperationException e) {
            throw new IllegalStateException("Creating " + impl.getName(), e);
        }
    }

    private static Constructor<?> constructor(Class<?> impl) throws NoSuchMethodException {
        Constructor<?>[] ctors = impl.getDeclaredConstructors();
        for (Constructor<?> c : ctors) {
            if (c.isAnnotationPresent(Inject.class)) {
                return c;
            }
        }
        if (ctors.length == 1) {
            return ctors[0];
        }
        Constructor<?> best = null;
        for (Constructor<?> c : ctors) {
            if (Modifier.isPublic(c.getModifiers())
                    && (best == null || c.getParameterCount() > best.getParameterCount())) {
                best = c;
            }
        }
        return best != null ? best : impl.getDeclaredConstructor();
    }

    /** Injects {@code @Inject}, {@code @PersistenceContext} and {@code @ConfigProperty} fields. */
    public void injectFields(Object instance, Class<?> type) throws IllegalAccessException {
        for (Class<?> c = type; c != null && c != Object.class; c = c.getSuperclass()) {
            for (Field f : c.getDeclaredFields()) {
                if (Modifier.isStatic(f.getModifiers())) {
                    continue;
                }
                boolean inject =
                        f.isAnnotationPresent(Inject.class)
                                || f.isAnnotationPresent(PersistenceContext.class)
                                || f.isAnnotationPresent(PersistenceUnit.class)
                                || f.isAnnotationPresent(ConfigProperty.class);
                if (!inject) {
                    continue;
                }
                f.setAccessible(true);
                if (f.get(instance) != null && !f.getType().isPrimitive()) {
                    continue;
                }
                f.set(instance, resolve(f.getType(), f.getGenericType(), f.getAnnotations()));
            }
        }
    }

    private Object resolve(Class<?> type, Type generic, Annotation[] annotations) {
        for (Annotation a : annotations) {
            if (a instanceof ConfigProperty cp) {
                return configValue(cp, type, generic);
            }
        }
        if (type == Event.class) {
            return beans.containsKey(Event.class) ? beans.get(Event.class) : events;
        }
        if (type == Optional.class) {
            Class<?> inner = rawArg(generic);
            try {
                return Optional.of(get(inner));
            } catch (IllegalStateException e) {
                return Optional.empty();
            }
        }
        if (type == jakarta.enterprise.inject.Instance.class
                || type == jakarta.inject.Provider.class) {
            Class<?> inner = rawArg(generic);
            @SuppressWarnings({"unchecked", "rawtypes"})
            Object instance = TestInstance.of((Class) inner, () -> get(inner));
            return instance;
        }
        return get(type);
    }

    private static Class<?> rawArg(Type generic) {
        if (generic instanceof ParameterizedType pt) {
            Type arg = pt.getActualTypeArguments()[0];
            if (arg instanceof Class<?> c) {
                return c;
            }
            if (arg instanceof ParameterizedType inner) {
                return (Class<?>) inner.getRawType();
            }
        }
        return Object.class;
    }

    private Object configValue(ConfigProperty cp, Class<?> type, Type generic) {
        String raw = properties.get(cp.name());
        if (raw == null && !ConfigProperty.UNCONFIGURED_VALUE.equals(cp.defaultValue())) {
            raw = cp.defaultValue();
        }
        if (type == Optional.class) {
            return raw == null ? Optional.empty() : Optional.of(convert(raw, rawArg(generic)));
        }
        if (raw == null) {
            return type.isPrimitive() ? convert(type == boolean.class ? "false" : "0", type) : null;
        }
        return convert(raw, type);
    }

    private static Object convert(String raw, Class<?> type) {
        if (type == String.class) {
            return raw;
        }
        if (type == boolean.class || type == Boolean.class) {
            return Boolean.parseBoolean(raw.trim());
        }
        if (type == int.class || type == Integer.class) {
            return Integer.parseInt(raw.trim());
        }
        if (type == long.class || type == Long.class) {
            return Long.parseLong(raw.trim());
        }
        if (type == double.class || type == Double.class) {
            return Double.parseDouble(raw.trim());
        }
        if (type == Duration.class) {
            String t = raw.trim();
            return t.startsWith("P") || t.startsWith("p")
                    ? Duration.parse(t)
                    : Duration.parse("PT" + t.toUpperCase(java.util.Locale.ROOT));
        }
        if (type == List.class) {
            return List.of(raw.split(","));
        }
        throw new IllegalArgumentException("Unsupported config type " + type);
    }

    /** All entity/embeddable/mapped-superclass types compiled into the proprietary main output. */
    private static List<Class<?>> entities() {
        List<Class<?>> cached = entityClasses;
        if (cached != null) {
            return cached;
        }
        List<Class<?>> found = new ArrayList<>();
        try {
            Path root =
                    Path.of(User.class.getProtectionDomain().getCodeSource().getLocation().toURI());
            if (!Files.isDirectory(root)) {
                throw new IllegalStateException("Expected a class directory, got " + root);
            }
            try (Stream<Path> paths = Files.walk(root)) {
                for (Path p : (Iterable<Path>) paths::iterator) {
                    String rel = root.relativize(p).toString().replace(File.separatorChar, '/');
                    if (!rel.endsWith(".class") || rel.contains("$")) {
                        continue;
                    }
                    String name = rel.substring(0, rel.length() - 6).replace('/', '.');
                    Class<?> c;
                    try {
                        c = Class.forName(name, false, User.class.getClassLoader());
                    } catch (Throwable t) {
                        continue;
                    }
                    if (c.isAnnotationPresent(Entity.class)
                            || c.isAnnotationPresent(Embeddable.class)
                            || c.isAnnotationPresent(MappedSuperclass.class)) {
                        found.add(c);
                    }
                }
            }
        } catch (java.io.IOException | URISyntaxException e) {
            throw new IllegalStateException(e);
        }
        entityClasses = found;
        return found;
    }

    /** Transaction-scoped EntityManager: the JTA-bound session, or a throwaway one outside a tx. */
    private static EntityManager sharedEntityManager(SessionFactory sf, TransactionManager tm) {
        InvocationHandler handler =
                (proxy, method, args) -> {
                    String name = method.getName();
                    if (method.getDeclaringClass() == Object.class) {
                        return switch (name) {
                            case "equals" -> proxy == args[0];
                            case "hashCode" -> System.identityHashCode(proxy);
                            default -> "SharedEntityManager";
                        };
                    }
                    if (name.equals("getEntityManagerFactory")
                            || name.equals("getFactory")
                            || name.equals("getSessionFactory")) {
                        return sf;
                    }
                    if (name.equals("close")) {
                        return null;
                    }
                    boolean inTx;
                    try {
                        int status = tm.getStatus();
                        inTx =
                                status == Status.STATUS_ACTIVE
                                        || status == Status.STATUS_MARKED_ROLLBACK;
                    } catch (SystemException e) {
                        inTx = false;
                    }
                    try {
                        if (inTx) {
                            return method.invoke(sf.getCurrentSession(), args);
                        }
                        Session s = sf.openSession();
                        boolean keepOpen =
                                name.startsWith("create")
                                        || name.equals("getCriteriaBuilder")
                                        || name.equals("unwrap")
                                        || name.equals("getDelegate");
                        try {
                            return method.invoke(s, args);
                        } finally {
                            if (!keepOpen) {
                                s.close();
                            }
                        }
                    } catch (InvocationTargetException e) {
                        throw e.getCause();
                    }
                };
        return (EntityManager)
                Proxy.newProxyInstance(
                        JpaTestContext.class.getClassLoader(),
                        new Class<?>[] {Session.class},
                        handler);
    }

    @Override
    public void close() {
        try {
            sessionFactory.close();
        } finally {
            dataSource.close();
            JtaEnvironment.stopArc();
        }
    }
}
