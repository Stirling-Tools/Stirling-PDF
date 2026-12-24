package stirling.software.proprietary.integration.purview.protection;

import java.lang.annotation.Documented;
import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;

/** Creates the bean only on servers with Purview protection on, so others never construct it. */
@Documented
@Target(ElementType.TYPE)
@Retention(RetentionPolicy.RUNTIME)
@ConditionalOnProperty(
        name = {
            "premium.pro-features.microsoft.enabled",
            "premium.pro-features.microsoft.rights-management.enabled"
        },
        havingValue = "true")
public @interface ConditionalOnRightsManagement {}
