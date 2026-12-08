package stirling.software.common.configuration;

import org.eclipse.microprofile.config.Config;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.context.Dependent;
import jakarta.enterprise.inject.Produces;
import jakarta.inject.Singleton;

import stirling.software.common.model.ApplicationProperties;

/**
 * Binds {@link ApplicationProperties} from settings.yml, environment variables and system
 * properties once, and exposes the sections other beans inject directly.
 *
 * <p>Section producers are {@link Dependent}: they hand out the live section object at injection
 * time, so a bean sees later in-place edits but not a wholesale replacement of the section.
 */
@ApplicationScoped
public class ApplicationPropertiesProducer {

    @Produces
    @Singleton
    ApplicationProperties applicationProperties(Config config) {
        ApplicationProperties properties = new ApplicationProperties();
        new RelaxedConfigBinder(config).bind("", properties);
        properties.migrateSsoAutoLoginFromEnvironment();
        properties.initializeFileUploadLimitFromEnv();
        return properties;
    }

    @Produces
    @Dependent
    ApplicationProperties.Security security(ApplicationProperties properties) {
        return properties.getSecurity();
    }

    @Produces
    @Dependent
    ApplicationProperties.Security.OAUTH2 oauth2(ApplicationProperties properties) {
        return properties.getSecurity().getOauth2();
    }

    @Produces
    @Dependent
    ApplicationProperties.Premium premium(ApplicationProperties properties) {
        return properties.getPremium();
    }

    @Produces
    @Dependent
    ApplicationProperties.System system(ApplicationProperties properties) {
        return properties.getSystem();
    }

    @Produces
    @Dependent
    ApplicationProperties.Datasource datasource(ApplicationProperties properties) {
        return properties.getSystem().getDatasource();
    }

    @Produces
    @Dependent
    ApplicationProperties.Mcp mcp(ApplicationProperties properties) {
        return properties.getMcp();
    }

    @Produces
    @Dependent
    ApplicationProperties.Policies policies(ApplicationProperties properties) {
        return properties.getPolicies();
    }

    @Produces
    @Dependent
    ApplicationProperties.Storage storage(ApplicationProperties properties) {
        return properties.getStorage();
    }
}
