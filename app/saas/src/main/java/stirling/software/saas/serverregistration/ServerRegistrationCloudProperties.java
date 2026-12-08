package stirling.software.saas.serverregistration;

import io.quarkus.arc.properties.IfBuildProperty;
import jakarta.enterprise.context.ApplicationScoped;
import java.util.Set;

import stirling.software.common.annotations.ConfigurationProperties;

import lombok.Getter;
import lombok.Setter;

/**
 * Cloud trust configuration; product IDs and the Ed25519 public key must belong to the configured
 * account.
 */
@Getter
@Setter
@ApplicationScoped
@IfBuildProperty(name = "stirling.flavor", stringValue = "saas")
@ConfigurationProperties(prefix = "stirling.server-registration")
public class ServerRegistrationCloudProperties {
    private Set<String> serverProductIds = Set.of();
    private String licensePublicKey;
}
