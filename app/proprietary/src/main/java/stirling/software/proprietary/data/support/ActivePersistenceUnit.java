package stirling.software.proprietary.data.support;

import javax.sql.DataSource;

import org.eclipse.microprofile.config.inject.ConfigProperty;

import io.agroal.api.AgroalDataSource;
import io.quarkus.hibernate.orm.PersistenceUnit;
import io.quarkus.runtime.StartupEvent;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.event.Observes;
import jakarta.enterprise.inject.Any;
import jakarta.enterprise.inject.Default;
import jakarta.enterprise.inject.Instance;
import jakarta.enterprise.inject.Produces;
import jakarta.inject.Singleton;
import jakarta.persistence.EntityManager;

import lombok.extern.slf4j.Slf4j;

import stirling.software.proprietary.data.JdbcTemplate;

/**
 * One persistence unit per database kind is built; {@link DatabaseConfigSource} activates the one
 * settings.yml selects. These producers expose it unqualified, as Spring's single unit was.
 */
@Slf4j
@ApplicationScoped
public class ActivePersistenceUnit {

    public static final String UNIT_PROPERTY = "stirling.persistence-unit";

    @ConfigProperty(name = UNIT_PROPERTY, defaultValue = DatabaseConfigSource.H2)
    String unit;

    @ConfigProperty(name = "system.datasource.enableCustomDatabase", defaultValue = "false")
    boolean customDatabase;

    @ConfigProperty(name = "stirling.flavor", defaultValue = "")
    String flavor;

    // Same lines as Spring's DatabaseConfig; the DB migration test greps for them
    void logSelection(@Observes StartupEvent event) {
        if ("saas".equals(flavor)) {
            return;
        }
        log.info(
                customDatabase
                        ? "Using custom database configuration"
                        : "Using default H2 database");
    }

    public String unit() {
        return unit;
    }

    @Produces
    @Default
    @Singleton
    EntityManager entityManager(@Any Instance<EntityManager> managers) {
        return managers.select(new PersistenceUnit.PersistenceUnitLiteral(unit)).get();
    }

    @Produces
    @Default
    @Singleton
    DataSource dataSource(@Any Instance<AgroalDataSource> sources) {
        return sources.select(new io.quarkus.agroal.DataSource.DataSourceLiteral(unit)).get();
    }

    @Produces
    @Singleton
    JdbcTemplate jdbcTemplate(DataSource dataSource) {
        return new JdbcTemplate(dataSource);
    }
}
