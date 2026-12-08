package stirling.software.proprietary.data;

/** A page request: zero-based page number, page size and ordering. */
public interface Pageable {

    static Pageable unpaged() {
        return Unpaged.INSTANCE;
    }

    static Pageable ofSize(int pageSize) {
        return PageRequest.of(0, pageSize);
    }

    default boolean isPaged() {
        return true;
    }

    default boolean isUnpaged() {
        return !isPaged();
    }

    int getPageNumber();

    int getPageSize();

    long getOffset();

    Sort getSort();

    Pageable next();

    Pageable first();

    default Pageable previousOrFirst() {
        return getPageNumber() == 0
                ? this
                : PageRequest.of(getPageNumber() - 1, getPageSize(), getSort());
    }

    default boolean hasPrevious() {
        return getPageNumber() > 0;
    }

    /** Unpaged singleton; paging accessors throw like Spring's. */
    enum Unpaged implements Pageable {
        INSTANCE;

        @Override
        public boolean isPaged() {
            return false;
        }

        @Override
        public int getPageNumber() {
            throw new UnsupportedOperationException();
        }

        @Override
        public int getPageSize() {
            throw new UnsupportedOperationException();
        }

        @Override
        public long getOffset() {
            throw new UnsupportedOperationException();
        }

        @Override
        public Sort getSort() {
            return Sort.unsorted();
        }

        @Override
        public Pageable next() {
            return this;
        }

        @Override
        public Pageable first() {
            return this;
        }
    }
}
