package stirling.software.proprietary.testsupport.forka;

import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import jakarta.enterprise.inject.Instance;
import jakarta.enterprise.inject.spi.Bean;

/** Mocked CDI {@link Instance}s that {@code Beans.getIfAvailable} resolves (or not). */
public final class Instances {

    private Instances() {}

    @SuppressWarnings("unchecked")
    public static <T> Instance<T> of(T value) {
        Instance<T> instance = mock(Instance.class);
        Instance.Handle<T> handle = mock(Instance.Handle.class);
        Bean<T> bean = mock(Bean.class);
        when(instance.isResolvable()).thenReturn(true);
        when(instance.isUnsatisfied()).thenReturn(false);
        when(instance.get()).thenReturn(value);
        when(instance.getHandle()).thenReturn(handle);
        when(handle.getBean()).thenReturn(bean);
        when(handle.get()).thenReturn(value);
        doReturn(Object.class).when(bean).getBeanClass();
        return instance;
    }

    @SuppressWarnings("unchecked")
    public static <T> Instance<T> empty() {
        Instance<T> instance = mock(Instance.class);
        when(instance.isResolvable()).thenReturn(false);
        when(instance.isUnsatisfied()).thenReturn(true);
        return instance;
    }
}
