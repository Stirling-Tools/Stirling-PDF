package stirling.software.proprietary.policy.source;

import java.io.Serializable;

import org.hibernate.annotations.Cache;
import org.hibernate.annotations.CacheConcurrencyStrategy;

import jakarta.persistence.Cacheable;
import jakarta.persistence.Column;
import jakarta.persistence.Convert;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Index;
import jakarta.persistence.Table;

import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

import stirling.software.proprietary.integration.crypto.LegacyDecryptStringConverter;

/**
 * JPA row for a {@link Source}. The whole source lives as JSON in {@code sourceJson} (authoritative
 * on read); the scalar columns are denormalized copies for querying. {@code owner} and {@code
 * teamId} are plain values, not foreign keys, to stay decoupled from the security entities -
 * matching {@link stirling.software.proprietary.policy.store.PolicyEntity}.
 */
@Entity
@Table(
        name = "policy_sources",
        indexes = @Index(name = "idx_policy_sources_team_id", columnList = "team_id"))
@Cacheable
@Cache(usage = CacheConcurrencyStrategy.READ_WRITE, region = "policy-sources")
@NoArgsConstructor
@Getter
@Setter
public class SourceEntity implements Serializable {

    private static final long serialVersionUID = 1L;

    @Id
    @Column(name = "id")
    private String id;

    @Column(name = "name")
    private String name;

    @Column(name = "type")
    private String type;

    @Column(name = "owner")
    private String owner;

    @Column(name = "team_id")
    private Long teamId;

    @Column(name = "enabled")
    private boolean enabled;

    // Plaintext at rest: the S3 credentials that used to live here now sit in a referenced
    // IntegrationConfig connection (still encrypted). Decrypts legacy ciphertext on read.
    @Convert(converter = LegacyDecryptStringConverter.class)
    @Column(name = "source_json", columnDefinition = "text")
    private String sourceJson;
}
