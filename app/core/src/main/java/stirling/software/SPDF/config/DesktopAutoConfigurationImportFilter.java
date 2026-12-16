package stirling.software.SPDF.config;

import java.util.Set;

import org.springframework.beans.factory.BeanClassLoaderAware;
import org.springframework.boot.autoconfigure.AutoConfigurationImportFilter;
import org.springframework.boot.autoconfigure.AutoConfigurationMetadata;
import org.springframework.context.EnvironmentAware;
import org.springframework.core.env.Environment;

/**
 * Drops auto-configurations whose optional integrations are absent from the desktop bundle.
 *
 * <p>The desktop app ships the core-only JAR (no proprietary modules). These auto-configurations
 * are conditional on classes that are never on that classpath, so they can never match; filtering
 * them in {@link AutoConfigurationImportFilter} skips their metadata/condition processing instead
 * of evaluating them on every start. Active only for the core-only JAR when {@code
 * STIRLING_PDF_TAURI_MODE=true}, which the Tauri sidecar sets.
 */
public class DesktopAutoConfigurationImportFilter
        implements AutoConfigurationImportFilter, EnvironmentAware, BeanClassLoaderAware {

    static final String DESKTOP_MODE_PROPERTY = "STIRLING_PDF_TAURI_MODE";

    private static final String PROPRIETARY_MARKER =
            "stirling.software.proprietary.security.configuration.SecurityConfiguration";

    /**
     * Springdoc auto-configurations for optional integrations absent from the desktop JAR. Boot's
     * built-in class filter does not pre-filter these (springdoc's condition metadata is not
     * available to it), so they would otherwise have their conditions evaluated on every start.
     */
    static final Set<String> DESKTOP_UNUSED_AUTO_CONFIGURATIONS =
            Set.of(
                    "org.springdoc.core.configuration.SpringDocDataRestConfiguration",
                    "org.springdoc.core.configuration.SpringDocFunctionCatalogConfiguration",
                    "org.springdoc.core.configuration.SpringDocGroovyConfiguration",
                    "org.springdoc.core.configuration.SpringDocHateoasConfiguration",
                    "org.springdoc.core.configuration.SpringDocJacksonKotlinModuleConfiguration",
                    "org.springdoc.core.configuration.SpringDocJavadocConfiguration",
                    "org.springdoc.core.configuration.SpringDocKotlinConfiguration",
                    "org.springdoc.core.configuration.SpringDocKotlinxConfiguration",
                    "org.springdoc.core.configuration.SpringDocPageableConfiguration",
                    "org.springdoc.core.configuration.SpringDocSecurityConfiguration",
                    "org.springdoc.core.configuration.SpringDocSortConfiguration");

    private Environment environment;
    private ClassLoader beanClassLoader;

    @Override
    public void setEnvironment(Environment environment) {
        this.environment = environment;
    }

    @Override
    public void setBeanClassLoader(ClassLoader beanClassLoader) {
        this.beanClassLoader = beanClassLoader;
    }

    @Override
    public boolean[] match(
            String[] autoConfigurationClasses,
            AutoConfigurationMetadata autoConfigurationMetadata) {
        boolean[] matches = new boolean[autoConfigurationClasses.length];
        boolean active = isDesktopCoreOnly();
        for (int i = 0; i < autoConfigurationClasses.length; i++) {
            String className = autoConfigurationClasses[i];
            matches[i] =
                    className == null
                            || !active
                            || !DESKTOP_UNUSED_AUTO_CONFIGURATIONS.contains(className);
        }
        return matches;
    }

    private boolean isDesktopCoreOnly() {
        if (!Boolean.parseBoolean(
                environment != null
                        ? environment.getProperty(DESKTOP_MODE_PROPERTY, "false")
                        : "false")) {
            return false;
        }
        // The filter list targets the core-only desktop JAR. A proprietary JAR in Tauri mode
        // (e.g. a developer running it directly) can activate SpringDoc Security, so leave it
        // untouched.
        return beanClassLoader != null
                && beanClassLoader.getResource(PROPRIETARY_MARKER.replace('.', '/') + ".class")
                        == null;
    }
}
