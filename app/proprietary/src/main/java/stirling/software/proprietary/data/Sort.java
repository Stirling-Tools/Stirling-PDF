package stirling.software.proprietary.data;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.stream.Stream;

/** Ordering for a repository query, as a list of property/direction pairs. */
public final class Sort implements Iterable<Sort.Order> {

    private static final Sort UNSORTED = new Sort(List.of());

    private final List<Order> orders;

    private Sort(List<Order> orders) {
        this.orders = List.copyOf(orders);
    }

    public static Sort by(String... properties) {
        return by(Direction.ASC, properties);
    }

    public static Sort by(Direction direction, String... properties) {
        return new Sort(Arrays.stream(properties).map(p -> new Order(direction, p)).toList());
    }

    public static Sort by(Order... orders) {
        return new Sort(List.of(orders));
    }

    public static Sort by(List<Order> orders) {
        return new Sort(orders);
    }

    public static Sort unsorted() {
        return UNSORTED;
    }

    public Sort descending() {
        return new Sort(orders.stream().map(o -> o.with(Direction.DESC)).toList());
    }

    public Sort ascending() {
        return new Sort(orders.stream().map(o -> o.with(Direction.ASC)).toList());
    }

    public Sort and(Sort other) {
        List<Order> all = new ArrayList<>(orders);
        other.forEach(all::add);
        return new Sort(all);
    }

    public boolean isSorted() {
        return !orders.isEmpty();
    }

    public boolean isUnsorted() {
        return orders.isEmpty();
    }

    public boolean isEmpty() {
        return orders.isEmpty();
    }

    public Order getOrderFor(String property) {
        return orders.stream()
                .filter(o -> o.getProperty().equals(property))
                .findFirst()
                .orElse(null);
    }

    public Stream<Order> stream() {
        return orders.stream();
    }

    public List<Order> toList() {
        return orders;
    }

    @Override
    public Iterator<Order> iterator() {
        return orders.iterator();
    }

    @Override
    public boolean equals(Object o) {
        return o instanceof Sort other && orders.equals(other.orders);
    }

    @Override
    public int hashCode() {
        return orders.hashCode();
    }

    @Override
    public String toString() {
        return orders.isEmpty() ? "UNSORTED" : orders.toString();
    }

    public enum Direction {
        ASC,
        DESC;

        public boolean isAscending() {
            return this == ASC;
        }

        public boolean isDescending() {
            return this == DESC;
        }

        public static Direction fromString(String value) {
            return valueOf(value.toUpperCase(Locale.ROOT));
        }
    }

    /** One property and its direction. */
    public static final class Order {
        private final Direction direction;
        private final String property;
        private final boolean ignoreCase;

        public Order(Direction direction, String property) {
            this(direction, property, false);
        }

        private Order(Direction direction, String property, boolean ignoreCase) {
            this.direction = direction == null ? Direction.ASC : direction;
            this.property = property;
            this.ignoreCase = ignoreCase;
        }

        public static Order asc(String property) {
            return new Order(Direction.ASC, property);
        }

        public static Order desc(String property) {
            return new Order(Direction.DESC, property);
        }

        public static Order by(String property) {
            return asc(property);
        }

        public Order ignoreCase() {
            return new Order(direction, property, true);
        }

        public Order with(Direction newDirection) {
            return new Order(newDirection, property, ignoreCase);
        }

        public Direction getDirection() {
            return direction;
        }

        public String getProperty() {
            return property;
        }

        public boolean isAscending() {
            return direction.isAscending();
        }

        public boolean isDescending() {
            return direction.isDescending();
        }

        public boolean isIgnoreCase() {
            return ignoreCase;
        }

        @Override
        public boolean equals(Object o) {
            return o instanceof Order other
                    && direction == other.direction
                    && property.equals(other.property)
                    && ignoreCase == other.ignoreCase;
        }

        @Override
        public int hashCode() {
            return (property.hashCode() * 31 + direction.hashCode()) * 31 + (ignoreCase ? 1 : 0);
        }

        @Override
        public String toString() {
            return property + ": " + direction;
        }
    }
}
