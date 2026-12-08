package stirling.software.common.util;

import io.quarkus.runtime.StartupEvent;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.event.Observes;

import stirling.software.common.configuration.ApplicationContext;

/**
 * Helper class that provides access to the ApplicationContext. Useful for getting beans in classes
 * that are not managed by Spring.
 */
@ApplicationScoped
public class ApplicationContextProvider {

    private static ApplicationContext applicationContext;

    void onStart(
            @Observes @jakarta.annotation.Priority(1) StartupEvent event,
            ApplicationContext context) {
        setApplicationContext(context);
    }

    public void setApplicationContext(ApplicationContext context) {
        applicationContext = context;
    }

    /**
     * Get a bean by class type.
     *
     * @param <T> The type of the bean
     * @param beanClass The class of the bean
     * @return The bean instance, or null if not found
     */
    public static <T> T getBean(Class<T> beanClass) {
        if (applicationContext == null) {
            return null;
        }
        try {
            return applicationContext.getBean(beanClass);
        } catch (RuntimeException e) {
            return null;
        }
    }

    /**
     * Get a bean by name and class type.
     *
     * @param <T> The type of the bean
     * @param name The name of the bean
     * @param beanClass The class of the bean
     * @return The bean instance, or null if not found
     */
    public static <T> T getBean(String name, Class<T> beanClass) {
        if (applicationContext == null) {
            return null;
        }
        try {
            return applicationContext.getBean(name, beanClass);
        } catch (RuntimeException e) {
            return null;
        }
    }

    /**
     * Check if a bean of the specified type exists.
     *
     * @param beanClass The class of the bean
     * @return true if the bean exists, false otherwise
     */
    public static boolean containsBean(Class<?> beanClass) {
        if (applicationContext == null) {
            return false;
        }
        try {
            applicationContext.getBean(beanClass);
            return true;
        } catch (RuntimeException e) {
            return false;
        }
    }
}
