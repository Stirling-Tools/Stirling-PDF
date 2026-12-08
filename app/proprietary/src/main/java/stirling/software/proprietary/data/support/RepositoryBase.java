package stirling.software.proprietary.data.support;

import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;

import jakarta.inject.Inject;
import jakarta.persistence.EntityManager;
import jakarta.persistence.TypedQuery;
import jakarta.persistence.metamodel.EntityType;
import jakarta.persistence.metamodel.SingularAttribute;

import stirling.software.proprietary.data.JpaRepository;
import stirling.software.proprietary.data.Page;
import stirling.software.proprietary.data.PageImpl;
import stirling.software.proprietary.data.Pageable;
import stirling.software.proprietary.data.Persistable;
import stirling.software.proprietary.data.Sort;

/**
 * CRUD half of every generated repository bean; the generated subclass routes its own abstract
 * methods through {@link #invoke}. Behaviour follows Spring Data JPA's {@code SimpleJpaRepository}.
 */
public abstract class RepositoryBase<T, ID> implements JpaRepository<T, ID> {

    private final Class<T> domainClass;
    private final Map<Method, QueryMethod> queries = new ConcurrentHashMap<>();

    @Inject protected EntityManager entityManager;

    protected RepositoryBase(Class<T> domainClass) {
        this.domainClass = domainClass;
    }

    /** Resolves a repository method for the generated code; a missing one is a processor bug. */
    protected static Method method(Class<?> type, String name, Class<?>... parameterTypes) {
        try {
            return type.getMethod(name, parameterTypes);
        } catch (NoSuchMethodException e) {
            throw new IllegalStateException(e);
        }
    }

    protected Object invoke(Method method, Object... args) {
        if (java.util.stream.Stream.class.isAssignableFrom(method.getReturnType())
                && !Transactions.active()) {
            throw new stirling.software.proprietary.data.InvalidDataAccessApiUsageException(
                    "You're trying to execute a streaming query method without a surrounding"
                            + " transaction that keeps the connection open",
                    null);
        }
        // Parsing needs the session, which only exists inside the transaction
        return translated(
                () ->
                        queries.computeIfAbsent(
                                        method, m -> new QueryMethod(m, domainClass, entityManager))
                                .execute(entityManager, args));
    }

    /** Runs a fragment method in the repository transaction, like every other method. */
    protected <R> R fragment(java.util.function.Supplier<R> work) {
        return translated(work);
    }

    protected void fragmentRun(Runnable work) {
        translatedRun(work);
    }

    protected EntityType<T> entityType() {
        return translated(() -> entityManager.getMetamodel().entity(domainClass));
    }

    protected String entityName() {
        return entityType().getName();
    }

    private String idAttribute() {
        EntityType<T> type = entityType();
        if (!type.hasSingleIdAttribute()) {
            return null;
        }
        return type.getId(type.getIdType().getJavaType()).getName();
    }

    boolean isNew(T entity) {
        if (entity instanceof Persistable<?> p) {
            return p.isNew();
        }
        EntityType<T> type = entityType();
        if (type.hasVersionAttribute()) {
            for (SingularAttribute<? super T, ?> attribute : type.getSingularAttributes()) {
                if (attribute.isVersion() && !attribute.getJavaType().isPrimitive()) {
                    return QueryMethod.readAttribute(entity, attribute) == null;
                }
            }
        }
        Object id =
                entityManager
                        .getEntityManagerFactory()
                        .getPersistenceUnitUtil()
                        .getIdentifier(entity);
        if (id == null) {
            return true;
        }
        return id instanceof Number n && n.longValue() == 0 && primitiveId(type);
    }

    private boolean primitiveId(EntityType<T> type) {
        return type.hasSingleIdAttribute() && type.getIdType().getJavaType().isPrimitive();
    }

    private Object idOf(T entity) {
        return entityManager
                .getEntityManagerFactory()
                .getPersistenceUnitUtil()
                .getIdentifier(entity);
    }

    /** Joins the caller's transaction or runs in a new one flushed before commit (Spring Data). */
    private <R> R translated(java.util.function.Supplier<R> work) {
        return Transactions.inTransaction(entityManager, work);
    }

    private void translatedRun(Runnable work) {
        Transactions.inTransaction(
                entityManager,
                () -> {
                    work.run();
                    return null;
                });
    }

    @Override
    public <S extends T> S save(S entity) {
        if (entity == null) {
            throw new IllegalArgumentException("Entity must not be null");
        }
        return translated(
                () -> {
                    if (isNew(entity)) {
                        entityManager.persist(entity);
                        return entity;
                    }
                    return entityManager.merge(entity);
                });
    }

    @Override
    public <S extends T> List<S> saveAll(Iterable<S> entities) {
        List<S> saved = new ArrayList<>();
        for (S entity : entities) {
            saved.add(save(entity));
        }
        return saved;
    }

    @Override
    public <S extends T> S saveAndFlush(S entity) {
        S saved = save(entity);
        flush();
        return saved;
    }

    @Override
    public <S extends T> List<S> saveAllAndFlush(Iterable<S> entities) {
        List<S> saved = saveAll(entities);
        flush();
        return saved;
    }

    @Override
    public Optional<T> findById(ID id) {
        if (id == null) {
            throw new IllegalArgumentException("The given id must not be null");
        }
        return translated(() -> Optional.ofNullable(entityManager.find(domainClass, id)));
    }

    @Override
    public boolean existsById(ID id) {
        if (id == null) {
            throw new IllegalArgumentException("The given id must not be null");
        }
        String idName = idAttribute();
        if (idName == null) {
            return findById(id).isPresent();
        }
        return translated(
                () ->
                        entityManager
                                        .createQuery(
                                                "select count(x) from "
                                                        + entityName()
                                                        + " x where x."
                                                        + idName
                                                        + " = :id",
                                                Long.class)
                                        .setParameter("id", id)
                                        .getSingleResult()
                                > 0);
    }

    @Override
    public List<T> findAll() {
        return findAll(Sort.unsorted());
    }

    @Override
    public List<T> findAll(Sort sort) {
        return translated(
                () ->
                        entityManager
                                .createQuery(
                                        "select x from "
                                                + entityName()
                                                + " x"
                                                + QueryMethod.orderBy("x", sort),
                                        domainClass)
                                .getResultList());
    }

    @Override
    public Page<T> findAll(Pageable pageable) {
        if (pageable == null || pageable.isUnpaged()) {
            List<T> all = findAll(pageable == null ? Sort.unsorted() : pageable.getSort());
            return new PageImpl<>(all);
        }
        return translated(
                () -> {
                    TypedQuery<T> query =
                            entityManager.createQuery(
                                    "select x from "
                                            + entityName()
                                            + " x"
                                            + QueryMethod.orderBy("x", pageable.getSort()),
                                    domainClass);
                    query.setFirstResult((int) pageable.getOffset());
                    query.setMaxResults(pageable.getPageSize());
                    List<T> content = query.getResultList();
                    return new PageImpl<>(content, pageable, count());
                });
    }

    @Override
    public List<T> findAllById(Iterable<ID> ids) {
        List<ID> list = new ArrayList<>();
        ids.forEach(list::add);
        if (list.isEmpty()) {
            return new ArrayList<>();
        }
        String idName = idAttribute();
        if (idName == null) {
            List<T> found = new ArrayList<>();
            for (ID id : list) {
                findById(id).ifPresent(found::add);
            }
            return found;
        }
        return translated(
                () ->
                        entityManager
                                .createQuery(
                                        "select x from "
                                                + entityName()
                                                + " x where x."
                                                + idName
                                                + " in :ids",
                                        domainClass)
                                .setParameter("ids", list)
                                .getResultList());
    }

    @Override
    public long count() {
        return translated(
                () ->
                        entityManager
                                .createQuery(
                                        "select count(x) from " + entityName() + " x", Long.class)
                                .getSingleResult());
    }

    @Override
    public void deleteById(ID id) {
        findById(id).ifPresent(this::delete);
    }

    @Override
    @SuppressWarnings("unchecked")
    public void delete(T entity) {
        if (entity == null) {
            throw new IllegalArgumentException("Entity must not be null");
        }
        translatedRun(
                () -> {
                    if (isNew(entity)) {
                        return;
                    }
                    Object id = idOf(entity);
                    T existing = id == null ? null : (T) entityManager.find(domainClass, id);
                    if (existing == null) {
                        return;
                    }
                    entityManager.remove(
                            entityManager.contains(entity) ? entity : entityManager.merge(entity));
                });
    }

    @Override
    public void deleteAllById(Iterable<? extends ID> ids) {
        for (ID id : ids) {
            deleteById(id);
        }
    }

    @Override
    public void deleteAll(Iterable<? extends T> entities) {
        for (T entity : entities) {
            delete(entity);
        }
    }

    @Override
    public void deleteAll() {
        for (T entity : findAll()) {
            delete(entity);
        }
    }

    @Override
    public void deleteAllInBatch() {
        translatedRun(
                () ->
                        entityManager
                                .createQuery("delete from " + entityName() + " x")
                                .executeUpdate());
    }

    @Override
    public void deleteAllInBatch(Iterable<T> entities) {
        List<Object> ids = new ArrayList<>();
        for (T entity : entities) {
            ids.add(idOf(entity));
        }
        deleteIds(ids);
    }

    @Override
    public void deleteAllByIdInBatch(Iterable<ID> ids) {
        List<Object> list = new ArrayList<>();
        ids.forEach(list::add);
        deleteIds(list);
    }

    @SuppressWarnings("unchecked")
    private void deleteIds(List<Object> ids) {
        if (ids.isEmpty()) {
            return;
        }
        String idName = idAttribute();
        if (idName == null) {
            for (Object id : ids) {
                deleteById((ID) id);
            }
            return;
        }
        translatedRun(
                () ->
                        entityManager
                                .createQuery(
                                        "delete from "
                                                + entityName()
                                                + " x where x."
                                                + idName
                                                + " in :ids")
                                .setParameter("ids", ids)
                                .executeUpdate());
    }

    @Override
    public void flush() {
        translatedRun(entityManager::flush);
    }

    @Override
    public T getReferenceById(ID id) {
        return translated(() -> entityManager.getReference(domainClass, id));
    }
}
