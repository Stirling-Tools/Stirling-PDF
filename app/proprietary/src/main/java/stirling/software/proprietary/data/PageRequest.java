package stirling.software.proprietary.data;

/** Immutable {@link Pageable}. */
public final class PageRequest implements Pageable {

    private final int page;
    private final int size;
    private final Sort sort;

    private PageRequest(int page, int size, Sort sort) {
        if (page < 0) {
            throw new IllegalArgumentException("Page index must not be less than zero");
        }
        if (size < 1) {
            throw new IllegalArgumentException("Page size must not be less than one");
        }
        this.page = page;
        this.size = size;
        this.sort = sort == null ? Sort.unsorted() : sort;
    }

    public static PageRequest of(int page, int size) {
        return new PageRequest(page, size, Sort.unsorted());
    }

    public static PageRequest of(int page, int size, Sort sort) {
        return new PageRequest(page, size, sort);
    }

    public static PageRequest of(
            int page, int size, Sort.Direction direction, String... properties) {
        return new PageRequest(page, size, Sort.by(direction, properties));
    }

    public static PageRequest ofSize(int size) {
        return of(0, size);
    }

    @Override
    public int getPageNumber() {
        return page;
    }

    @Override
    public int getPageSize() {
        return size;
    }

    @Override
    public long getOffset() {
        return (long) page * size;
    }

    @Override
    public Sort getSort() {
        return sort;
    }

    @Override
    public PageRequest next() {
        return new PageRequest(page + 1, size, sort);
    }

    @Override
    public PageRequest first() {
        return new PageRequest(0, size, sort);
    }

    public PageRequest withPage(int pageNumber) {
        return new PageRequest(pageNumber, size, sort);
    }

    public PageRequest withSort(Sort newSort) {
        return new PageRequest(page, size, newSort);
    }

    @Override
    public boolean equals(Object o) {
        return o instanceof PageRequest other
                && page == other.page
                && size == other.size
                && sort.equals(other.sort);
    }

    @Override
    public int hashCode() {
        return (page * 31 + size) * 31 + sort.hashCode();
    }

    @Override
    public String toString() {
        return "Page request [number: " + page + ", size " + size + ", sort: " + sort + "]";
    }
}
