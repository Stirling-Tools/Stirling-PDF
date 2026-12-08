package stirling.software.common.web.mvc;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

/** Collects interceptor registrations; ordered by {@code order}, then registration order. */
public class InterceptorRegistry {
    private final List<InterceptorRegistration> registrations = new ArrayList<>();

    public InterceptorRegistration addInterceptor(HandlerInterceptor interceptor) {
        InterceptorRegistration r = new InterceptorRegistration(interceptor);
        registrations.add(r);
        return r;
    }

    public List<InterceptorRegistration> getRegistrations() {
        List<InterceptorRegistration> sorted = new ArrayList<>(registrations);
        sorted.sort(Comparator.comparingInt(InterceptorRegistration::getOrder));
        return sorted;
    }
}
