package stirling.software.common.annotations;

/** Implemented by components that sort themselves; lower values run first. */
public interface Ordered {

    int HIGHEST_PRECEDENCE = Integer.MIN_VALUE;
    int LOWEST_PRECEDENCE = Integer.MAX_VALUE;

    int getOrder();

    /** Order from {@link Ordered}, else {@link Order}, else lowest. */
    static int of(Object o) {
        if (o instanceof Ordered ordered) {
            return ordered.getOrder();
        }
        Class<?> type = stirling.software.common.util.Annotations.userClass(o.getClass());
        Order order = type.getAnnotation(Order.class);
        return order == null ? LOWEST_PRECEDENCE : order.value();
    }
}
