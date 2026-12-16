package stirling.software.proprietary.security.configuration;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import org.springframework.util.ClassUtils;

import jakarta.annotation.PostConstruct;

/**
 * Fails fast when {@code mail.enabled=true} but this image was built without the mail stack
 * (standard Docker images prune {@code spring-boot-mail} in jar-extract unless
 * {@code INCLUDE_MAIL=true}; {@code angus-mail} stays for EML/MSG parsing). Without this guard
 * the failure surfaces later as an obscure {@code NoClassDefFoundError} for {@code MailProperties}
 * when {@code MailConfig}'s
 * {@code @EnableConfigurationProperties} is processed. The bean conditions on {@code MailConfig},
 * {@code EmailService}, {@code EmailController} and {@code SigningNotificationListener} carry the
 * matching string-form {@code @ConditionalOnClass} so mail stays inert when the jars are absent and
 * mail is off; keep the two in sync.
 */
@Configuration
public class MailGuardConfig {

    private final Environment environment;

    @Autowired
    public MailGuardConfig(Environment environment) {
        this.environment = environment;
    }

    @PostConstruct
    void validateMailStackPresent() {
        if (environment.getProperty("mail.enabled", Boolean.class, false)
                && !ClassUtils.isPresent(
                        "org.springframework.boot.mail.autoconfigure.MailProperties",
                        MailGuardConfig.class.getClassLoader())) {
            throw new IllegalStateException(
                    "mail.enabled=true but this image was built without the mail stack."
                            + " Rebuild with INCLUDE_MAIL=true, use the fat image, or set"
                            + " mail.enabled=false.");
        }
    }
}
