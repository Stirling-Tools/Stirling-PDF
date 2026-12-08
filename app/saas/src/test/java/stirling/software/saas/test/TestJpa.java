package stirling.software.saas.test;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.io.File;
import java.io.IOException;
import java.lang.reflect.Field;
import java.net.JarURLConnection;
import java.net.URISyntaxException;
import java.net.URL;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.jar.JarEntry;
import java.util.jar.JarFile;

import javax.sql.DataSource;

import org.h2.jdbcx.JdbcDataSource;
import org.hibernate.jpa.HibernatePersistenceConfiguration;
import org.mockito.MockedStatic;
import org.mockito.Mockito;

import io.quarkus.arc.Arc;
import io.quarkus.arc.ArcContainer;
import io.quarkus.arc.InstanceHandle;

import jakarta.persistence.Embeddable;
import jakarta.persistence.Entity;
import jakarta.persistence.EntityManager;
import jakarta.persistence.EntityManagerFactory;
import jakarta.persistence.EntityTransaction;
import jakarta.persistence.MappedSuperclass;
import jakarta.transaction.Status;
import jakarta.transaction.Synchronization;
import jakarta.transaction.Transaction;
import jakarta.transaction.TransactionManager;

import stirling.software.proprietary.data.JdbcTemplate;
import stirling.software.proprietary.data.PlatformTransactionManager;
import stirling.software.proprietary.data.support.JtaPlatformTransactionManager;

/**
 * Plain Hibernate on in-memory H2 standing in for Spring's {@code @DataJpaTest}. Generated
 * repositories get its EntityManager and an Arc stub whose TransactionManager drives it.
 */
public final class TestJpa implements AutoCloseable {

    private final EntityManagerFactory emf;
    private final ThreadLocal<EntityManager> current = new ThreadLocal<>();
    private final List<EntityManager> opened = new java.util.concurrent.CopyOnWriteArrayList<>();
    private final EntityManager em;
    private final JdbcDataSource dataSource;
    private final LocalTransactionManager tm;
    private final ArcContainer container;
    private final MockedStatic<Arc> arc;

    private TestJpa(EntityManagerFactory emf, JdbcDataSource dataSource) {
        this.emf = emf;
        this.dataSource = dataSource;
        this.em =
                (EntityManager)
                        java.lang.reflect.Proxy.newProxyInstance(
                                EntityManager.class.getClassLoader(),
                                new Class<?>[] {EntityManager.class},
                                (proxy, method, args) -> {
                                    try {
                                        return method.invoke(threadEm(), args);
                                    } catch (java.lang.reflect.InvocationTargetException e) {
                                        throw e.getCause();
                                    }
                                });
        this.tm = new LocalTransactionManager(this::threadEm);
        container = mock(ArcContainer.class);
        @SuppressWarnings("unchecked")
        InstanceHandle<TransactionManager> handle = mock(InstanceHandle.class);
        when(handle.get()).thenReturn(tm);
        when(container.instance(any(Class.class)))
                .thenAnswer(inv -> inv.getArgument(0) == TransactionManager.class ? handle : null);
        this.arc = Mockito.mockStatic(Arc.class);
        arc.when(Arc::container).thenReturn(container);
    }

    private EntityManager threadEm() {
        EntityManager e = current.get();
        if (e == null) {
            e = emf.createEntityManager();
            current.set(e);
            opened.add(e);
        }
        return e;
    }

    /** Makes repositories usable on a worker thread; static mocks are per thread. */
    public MockedStatic<Arc> attachThread() {
        MockedStatic<Arc> local = Mockito.mockStatic(Arc.class);
        local.when(Arc::container).thenReturn(container);
        return local;
    }

    /** Runs {@code work} in its own transaction, as a {@code @Transactional} bean method would. */
    public <R> R inTransaction(java.util.function.Supplier<R> work) {
        boolean begun = tm.getStatus() == Status.STATUS_NO_TRANSACTION;
        if (begun) tm.begin();
        try {
            R result = work.get();
            if (begun) {
                threadEm().flush();
                tm.commit();
            }
            return result;
        } catch (RuntimeException | Error e) {
            if (begun) tm.rollback();
            throw e;
        }
    }

    public void inTransaction(Runnable work) {
        inTransaction(
                () -> {
                    work.run();
                    return null;
                });
    }

    /** Boots every entity under {@code packages} on a fresh H2 database (PostgreSQL mode). */
    public static TestJpa boot(Map<String, ?> properties, String... packages) {
        String url = "jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=PostgreSQL;DB_CLOSE_DELAY=-1;LOCK_TIMEOUT=10000";
        JdbcDataSource ds = new JdbcDataSource();
        ds.setURL(url);
        ds.setUser("sa");
        HibernatePersistenceConfiguration cfg =
                new HibernatePersistenceConfiguration("test")
                        .managedClasses(scan(packages))
                        .property("hibernate.connection.datasource", ds)
                        .property(
                                "hibernate.physical_naming_strategy",
                                "org.hibernate.boot.model.naming.CamelCaseToUnderscoresNamingStrategy")
                        .property(
                                "hibernate.implicit_naming_strategy",
                                "stirling.software.proprietary.data.support.SpringImplicitNamingStrategy")
                        .property("hibernate.hbm2ddl.auto", "create-drop")
                        .property("hibernate.hbm2ddl.create_namespaces", "true")
                        .property("hibernate.accessor.strategy", "reflection")
                        .property("hibernate.show_sql", "false");
        Map<String, Object> props = new HashMap<>(properties);
        props.forEach(cfg::property);
        return new TestJpa(cfg.createEntityManagerFactory(), ds);
    }

    /**
     * A JCache manager pre-declaring the regions the Quarkus config sizes, standing in for the
     * old caffeine application.conf so missing_cache_strategy=fail still catches typos.
     */
    public static javax.cache.CacheManager declaredRegions() {
        java.util.Properties config = new java.util.Properties();
        try {
            var urls =
                    TestJpa.class.getClassLoader()
                            .getResources("META-INF/microprofile-config.properties");
            while (urls.hasMoreElements()) {
                try (var in = urls.nextElement().openStream()) {
                    config.load(in);
                }
            }
        } catch (java.io.IOException e) {
            throw new java.io.UncheckedIOException(e);
        }
        java.util.regex.Pattern region =
                java.util.regex.Pattern.compile(
                        "quarkus\\.hibernate-orm\\.\"postgresql\"\\.cache\\.\"([^\"]+)\".*");
        javax.cache.CacheManager manager =
                javax.cache.Caching.getCachingProvider(
                                "com.github.benmanes.caffeine.jcache.spi.CaffeineCachingProvider")
                        .getCacheManager(
                                java.net.URI.create("test:" + UUID.randomUUID()),
                                TestJpa.class.getClassLoader());
        config.stringPropertyNames().stream()
                .map(region::matcher)
                .filter(java.util.regex.Matcher::matches)
                .map(m -> m.group(1))
                .distinct()
                .forEach(n -> manager.createCache(n, new javax.cache.configuration.MutableConfiguration<>()));
        return manager;
    }

    public static TestJpa boot(String... packages) {
        return boot(Map.of(), packages);
    }

    public EntityManager em() {
        return em;
    }

    public EntityManagerFactory emf() {
        return emf;
    }

    public DataSource dataSource() {
        return dataSource;
    }

    public JdbcTemplate jdbc() {
        return new JdbcTemplate(dataSource);
    }

    public TransactionManager transactionManager() {
        return tm;
    }

    public PlatformTransactionManager platformTransactionManager() {
        return new JtaPlatformTransactionManager(tm);
    }

    /** Opens the test-wide transaction a {@code @DataJpaTest} runs each test in. */
    public void begin() {
        tm.begin();
    }

    public void rollback() {
        tm.rollback();
    }

    /** The generated repository implementation, wired to this EntityManager. */
    @SuppressWarnings("unchecked")
    public <R> R repository(Class<R> type) {
        try {
            Class<?> impl = Class.forName(type.getName() + "_DataImpl", true, type.getClassLoader());
            return (R) wire(impl.getDeclaredConstructor().newInstance());
        } catch (ReflectiveOperationException e) {
            throw new IllegalStateException(e);
        }
    }

    private Object wire(Object target) throws ReflectiveOperationException {
        for (Class<?> c = target.getClass(); c != Object.class; c = c.getSuperclass()) {
            for (Field f : c.getDeclaredFields()) {
                if (f.getType() == EntityManager.class) {
                    f.setAccessible(true);
                    f.set(target, em);
                } else if (f.getName().startsWith("fragment")
                        && f.isAnnotationPresent(jakarta.inject.Inject.class)) {
                    f.setAccessible(true);
                    var ctor = f.getType().getDeclaredConstructor();
                    ctor.setAccessible(true);
                    f.set(target, wire(ctor.newInstance()));
                }
            }
        }
        return target;
    }

    @Override
    public void close() {
        try {
            for (EntityManager e : opened) {
                if (e.getTransaction().isActive()) e.getTransaction().rollback();
                e.close();
            }
            emf.close();
        } finally {
            arc.close();
        }
    }

    private static List<Class<?>> scan(String... packages) {
        return scanAnnotated(List.of(Entity.class, Embeddable.class, MappedSuperclass.class), packages);
    }

    /** Classes under {@code packages} carrying any of {@code annotations}. */
    public static List<Class<?>> scanAnnotated(
            List<Class<? extends java.lang.annotation.Annotation>> annotations, String... packages) {
        Set<Class<?>> out = new LinkedHashSet<>();
        ClassLoader cl = Thread.currentThread().getContextClassLoader();
        for (String pkg : packages) {
            String path = pkg.replace('.', '/');
            try {
                Enumeration<URL> roots = cl.getResources(path);
                while (roots.hasMoreElements()) {
                    URL url = roots.nextElement();
                    List<String> names = new ArrayList<>();
                    if ("jar".equals(url.getProtocol())) {
                        JarURLConnection conn = (JarURLConnection) url.openConnection();
                        try (JarFile jar = conn.getJarFile()) {
                            for (Enumeration<JarEntry> e = jar.entries(); e.hasMoreElements(); ) {
                                String n = e.nextElement().getName();
                                if (n.startsWith(path + "/") && n.endsWith(".class")) names.add(n);
                            }
                        }
                    } else {
                        File dir = new File(url.toURI());
                        walk(dir, path, names);
                    }
                    for (String n : names) {
                        String cn = n.substring(0, n.length() - 6).replace('/', '.');
                        try {
                            Class<?> c = Class.forName(cn, false, cl);
                            if (annotations.stream().anyMatch(c::isAnnotationPresent)) {
                                out.add(c);
                            }
                        } catch (Throwable ignored) {
                            // unloadable class: not an entity this test needs
                        }
                    }
                }
            } catch (IOException | URISyntaxException e) {
                throw new IllegalStateException(e);
            }
        }
        return new ArrayList<>(out);
    }

    private static void walk(File dir, String prefix, List<String> names) {
        File[] files = dir.listFiles();
        if (files == null) return;
        for (File f : files) {
            if (f.isDirectory()) {
                walk(f, prefix + "/" + f.getName(), names);
            } else if (f.getName().endsWith(".class")) {
                names.add(prefix + "/" + f.getName());
            }
        }
    }

    /** JTA view of a resource-local transaction; each transaction gets a fresh context. */
    static final class LocalTransactionManager implements TransactionManager {
        private final java.util.function.Supplier<EntityManager> ems;
        private final ThreadLocal<List<Synchronization>> syncsByThread =
                ThreadLocal.withInitial(ArrayList::new);

        LocalTransactionManager(java.util.function.Supplier<EntityManager> ems) {
            this.ems = ems;
        }

        private EntityTransaction tx() {
            return ems.get().getTransaction();
        }

        @Override
        public void begin() {
            tx().begin();
        }

        @Override
        public void commit() {
            try {
                if (tx().getRollbackOnly()) {
                    tx().rollback();
                    after(Status.STATUS_ROLLEDBACK);
                    throw new IllegalStateException("Transaction marked rollback-only");
                }
                syncsByThread.get().forEach(Synchronization::beforeCompletion);
                tx().commit();
                after(Status.STATUS_COMMITTED);
            } finally {
                ems.get().clear();
            }
        }

        @Override
        public void rollback() {
            try {
                if (tx().isActive()) tx().rollback();
                after(Status.STATUS_ROLLEDBACK);
            } finally {
                ems.get().clear();
            }
        }

        private void after(int status) {
            List<Synchronization> copy = List.copyOf(syncsByThread.get());
            syncsByThread.get().clear();
            copy.forEach(s -> s.afterCompletion(status));
        }

        @Override
        public void setRollbackOnly() {
            tx().setRollbackOnly();
        }

        @Override
        public int getStatus() {
            if (!tx().isActive()) return Status.STATUS_NO_TRANSACTION;
            return tx().getRollbackOnly() ? Status.STATUS_MARKED_ROLLBACK : Status.STATUS_ACTIVE;
        }

        @Override
        public Transaction getTransaction() {
            if (!tx().isActive()) return null;
            return new Transaction() {
                @Override
                public void commit() {
                    LocalTransactionManager.this.commit();
                }

                @Override
                public boolean delistResource(javax.transaction.xa.XAResource r, int flag) {
                    return false;
                }

                @Override
                public boolean enlistResource(javax.transaction.xa.XAResource r) {
                    return false;
                }

                @Override
                public int getStatus() {
                    return LocalTransactionManager.this.getStatus();
                }

                @Override
                public void registerSynchronization(Synchronization sync) {
                    syncsByThread.get().add(sync);
                }

                @Override
                public void rollback() {
                    LocalTransactionManager.this.rollback();
                }

                @Override
                public void setRollbackOnly() {
                    LocalTransactionManager.this.setRollbackOnly();
                }
            };
        }

        @Override
        public void setTransactionTimeout(int seconds) {}

        @Override
        public Transaction suspend() {
            throw new UnsupportedOperationException("REQUIRES_NEW is not supported in TestJpa");
        }

        @Override
        public void resume(Transaction tobj) {
            throw new UnsupportedOperationException("REQUIRES_NEW is not supported in TestJpa");
        }
    }
}
