package stirling.software.proprietary.testsupport;

import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.mock;

import jakarta.enterprise.event.Event;
import jakarta.enterprise.inject.Instance;

import stirling.software.proprietary.testsupport.forkc.TestBeans;

/** Typed Mockito helpers for generic CDI types. */
public final class TestMocks {

    private TestMocks() {}

    @SuppressWarnings("unchecked")
    public static Event<Object> mockEvent() {
        return mock(Event.class);
    }

    /**
     * Makes a mocked {@link Instance} resolve to {@code value} through {@code Beans.getIfAvailable}
     * (Spring's {@code ObjectProvider.getIfAvailable}); {@code null} makes it unavailable.
     */
    @SuppressWarnings({"unchecked", "rawtypes"})
    public static <T> void stubAvailable(Instance<T> instance, T value) {
        if (value == null) {
            lenient().when(instance.isResolvable()).thenReturn(false);
            lenient().when(instance.isUnsatisfied()).thenReturn(true);
            return;
        }
        TestBeans.stubAvailable((Instance) instance, (Class) Object.class, value);
    }
}
