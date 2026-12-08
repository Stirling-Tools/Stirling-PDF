package stirling.software.proprietary.data;

import java.util.Iterator;
import java.util.List;
import java.util.function.Function;

/** Default {@link Page}. */
public class PageImpl<T> implements Page<T> {

    private final List<T> content;
    private final Pageable pageable;
    private final long total;

    public PageImpl(List<T> content, Pageable pageable, long total) {
        this.content = java.util.Collections.unmodifiableList(new java.util.ArrayList<>(content));
        this.pageable = pageable == null ? Pageable.unpaged() : pageable;
        // Same correction Spring applies when the last page is short.
        long fromContent =
                this.pageable.isPaged()
                        ? this.pageable.getOffset() + content.size()
                        : content.size();
        this.total =
                this.pageable.isPaged()
                                && !content.isEmpty()
                                && this.pageable.getOffset() + this.pageable.getPageSize() > total
                        ? fromContent
                        : total;
    }

    public PageImpl(List<T> content) {
        this(content, Pageable.unpaged(), content == null ? 0 : content.size());
    }

    @Override
    public List<T> getContent() {
        return content;
    }

    @Override
    public long getTotalElements() {
        return total;
    }

    @Override
    public int getTotalPages() {
        return getSize() == 0 ? 1 : (int) Math.ceil((double) total / (double) getSize());
    }

    @Override
    public int getNumber() {
        return pageable.isPaged() ? pageable.getPageNumber() : 0;
    }

    @Override
    public int getSize() {
        return pageable.isPaged() ? pageable.getPageSize() : content.size();
    }

    @Override
    public int getNumberOfElements() {
        return content.size();
    }

    @Override
    public Pageable getPageable() {
        return pageable;
    }

    @Override
    public Iterator<T> iterator() {
        return content.iterator();
    }

    @Override
    public <U> Page<U> map(Function<? super T, ? extends U> converter) {
        List<U> mapped = content.stream().<U>map(converter).toList();
        return new PageImpl<>(mapped, pageable, total);
    }

    @Override
    public String toString() {
        return "Page "
                + (getNumber() + 1)
                + " of "
                + getTotalPages()
                + " containing "
                + content.size()
                + " instances";
    }
}
