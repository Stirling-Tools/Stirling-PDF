package stirling.software.common.configuration;

import java.beans.Introspector;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.inject.Any;
import jakarta.enterprise.inject.spi.Bean;
import jakarta.enterprise.inject.spi.BeanManager;
import jakarta.inject.Inject;

/** Programmatic bean lookup by type or name over the CDI container. */
@ApplicationScoped
public class ApplicationContext {

    @Inject BeanManager beanManager;
    @Inject Environment environment;

    public <T> T getBean(Class<T> type) {
        Set<Bean<?>> beans = beanManager.getBeans(type, Any.Literal.INSTANCE);
        Bean<?> bean = beanManager.resolve(beans);
        if (bean == null) {
            throw new IllegalStateException("No bean of type " + type.getName());
        }
        return type.cast(
                beanManager.getReference(bean, type, beanManager.createCreationalContext(bean)));
    }

    public Object getBean(String name) {
        Bean<?> bean = byName(name);
        return beanManager.getReference(
                bean, Object.class, beanManager.createCreationalContext(bean));
    }

    public <T> T getBean(String name, Class<T> type) {
        Bean<?> bean = byName(name);
        return type.cast(
                beanManager.getReference(bean, type, beanManager.createCreationalContext(bean)));
    }

    public boolean containsBean(String name) {
        try {
            byName(name);
            return true;
        } catch (IllegalStateException e) {
            return false;
        }
    }

    public <T> Map<String, T> getBeansOfType(Class<T> type) {
        Map<String, T> out = new LinkedHashMap<>();
        for (Bean<?> bean : beanManager.getBeans(type, Any.Literal.INSTANCE)) {
            String name =
                    bean.getName() != null
                            ? bean.getName()
                            : Introspector.decapitalize(bean.getBeanClass().getSimpleName());
            out.put(
                    name,
                    type.cast(
                            beanManager.getReference(
                                    bean, type, beanManager.createCreationalContext(bean))));
        }
        return out;
    }

    public Environment getEnvironment() {
        return environment;
    }

    private Bean<?> byName(String name) {
        Set<Bean<?>> named = beanManager.getBeans(name);
        if (!named.isEmpty()) {
            return beanManager.resolve(named);
        }
        for (Bean<?> bean : beanManager.getBeans(Object.class, Any.Literal.INSTANCE)) {
            if (name.equals(Introspector.decapitalize(bean.getBeanClass().getSimpleName()))) {
                return bean;
            }
        }
        throw new IllegalStateException("No bean named " + name);
    }
}
