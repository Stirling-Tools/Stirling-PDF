package stirling.software.proprietary.data;

import java.util.List;
import java.util.function.Function;
import java.util.stream.Stream;

/** One page of a query result plus the total count. */
public interface Page<T> extends Iterable<T> {

    static <T> Page<T> empty() {
        return new PageImpl<>(List.of());
    }

    static <T> Page<T> empty(Pageable pageable) {
        return new PageImpl<>(List.of(), pageable, 0);
    }

    List<T> getContent();

    long getTotalElements();

    int getTotalPages();

    int getNumber();

    int getSize();

    int getNumberOfElements();

    Pageable getPageable();

    default Sort getSort() {
        return getPageable().getSort();
    }

    default boolean hasContent() {
        return !getContent().isEmpty();
    }

    default boolean isEmpty() {
        return getContent().isEmpty();
    }

    default boolean isFirst() {
        return !hasPrevious();
    }

    default boolean isLast() {
        return !hasNext();
    }

    default boolean hasNext() {
        return getNumber() + 1 < getTotalPages();
    }

    default boolean hasPrevious() {
        return getNumber() > 0;
    }

    default Pageable nextPageable() {
        return hasNext() ? getPageable().next() : Pageable.unpaged();
    }

    default Stream<T> stream() {
        return getContent().stream();
    }

    default List<T> toList() {
        return getContent();
    }

    <U> Page<U> map(Function<? super T, ? extends U> converter);
}
