package stirling.software.saas.config;

import io.quarkus.runtime.StartupEvent;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.event.Observes;
import org.eclipse.microprofile.config.inject.ConfigProperty;
import stirling.software.common.annotations.Conditional;
import stirling.software.common.configuration.Environment;

import lombok.extern.slf4j.Slf4j;

/** Logs which Supabase project this backend is talking to, and its schema policy. */
@Slf4j
@ApplicationScoped
@Conditional(DevOrStagingProfileCondition.class)
public class SaasProjectNotice {

    private final Environment environment;
    private final String projectRef;
    private final String ddlAuto;

    public SaasProjectNotice(
            Environment environment,
            @ConfigProperty(name = "app.supabase.project-ref") java.util.Optional<String> projectRef,
            @ConfigProperty(name = "spring.jpa.hibernate.ddl-auto", defaultValue = "none") String ddlAuto) {
        this.environment = environment;
        this.projectRef = projectRef.orElse("unknown");
        this.ddlAuto = ddlAuto;
    }

    public void announceProject(@Observes StartupEvent startupEvent) {
        boolean staging = environment.matchesProfiles("staging");
        if (staging) {
            log.info(
                    """
                    SaaS staging profile: Supabase project {}, ddl-auto={}. This is the SHARED \
                    long-lived environment, so its data and schema are not yours alone. Testing an \
                    open SaaS PR? Use that PR's preview branch instead \
                    (SAAS_DEV_PROJECT_REF in app/.env.saas.local); staging will not have its \
                    migrations.\
                    """,
                    projectRef,
                    ddlAuto);
            return;
        }
        log.info(
                "SaaS dev profile: Supabase preview branch {}, ddl-auto={}. Disposable, so Hibernate"
                        + " is allowed to add the inherited tables the migrations do not create.",
                projectRef,
                ddlAuto);
    }
}
