package stirling.software.proprietary.testsupport.forkb;

import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.mock;

import java.util.List;

import jakarta.enterprise.inject.Instance;
import jakarta.enterprise.inject.spi.Bean;

/** Mockito {@link Instance}s shaped like ArC's: resolvable with one active bean, or empty. */
public final class Instances {

    private Instances() {}

    /** {@code value} as the single bean, or an unresolvable instance when null. */
    @SuppressWarnings("unchecked")
    public static <T> Instance<T> of(T value) {
        Instance<T> instance = mock(Instance.class);
        if (value == null) {
            lenient().when(instance.isResolvable()).thenReturn(false);
            lenient().when(instance.isUnsatisfied()).thenReturn(true);
            lenient().when(instance.stream()).thenAnswer(i -> java.util.stream.Stream.empty());
            lenient().when(instance.iterator()).thenAnswer(i -> List.<T>of().iterator());
            return instance;
        }
        Bean<T> bean = mock(Bean.class);
        lenient().when(bean.getBeanClass()).thenReturn((Class) Object.class);
        Instance.Handle<T> handle = mock(Instance.Handle.class);
        lenient().when(handle.get()).thenReturn(value);
        lenient().when(handle.getBean()).thenReturn(bean);
        lenient().when(instance.isResolvable()).thenReturn(true);
        lenient().when(instance.get()).thenReturn(value);
        lenient().when(instance.getHandle()).thenReturn(handle);
        lenient()
                .when(instance.handlesStream())
                .thenAnswer(i -> java.util.stream.Stream.of(handle));
        lenient().when(instance.stream()).thenAnswer(i -> java.util.stream.Stream.of(value));
        lenient().when(instance.iterator()).thenAnswer(i -> List.of(value).iterator());
        return instance;
    }
}
