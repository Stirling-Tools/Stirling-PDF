package stirling.software.proprietary.data;

import java.util.List;
import java.util.Optional;

/**
 * Spring Data shaped repository. Interfaces extending it get a generated CDI bean (see {@code
 * RepositoryProcessor}) whose abstract methods run as derived queries or {@link Query}.
 */
public interface JpaRepository<T, ID> {

    /** Inserts a new entity or merges a detached one; use the returned instance afterwards. */
    <S extends T> S save(S entity);

    <S extends T> List<S> saveAll(Iterable<S> entities);

    <S extends T> S saveAndFlush(S entity);

    <S extends T> List<S> saveAllAndFlush(Iterable<S> entities);

    Optional<T> findById(ID id);

    boolean existsById(ID id);

    List<T> findAll();

    List<T> findAll(Sort sort);

    Page<T> findAll(Pageable pageable);

    List<T> findAllById(Iterable<ID> ids);

    long count();

    void deleteById(ID id);

    void delete(T entity);

    void deleteAllById(Iterable<? extends ID> ids);

    void deleteAll(Iterable<? extends T> entities);

    void deleteAll();

    void deleteAllInBatch();

    void deleteAllInBatch(Iterable<T> entities);

    void deleteAllByIdInBatch(Iterable<ID> ids);

    void flush();

    T getReferenceById(ID id);
}
