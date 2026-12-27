package stirling.software.saas.sso;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import lombok.RequiredArgsConstructor;

/**
 * Transactional persistence for SSO connections, identity bindings and single-use login attempts.
 */
@Repository
@Profile("saas")
@RequiredArgsConstructor
public class CompanySsoStore {
    private final JdbcTemplate jdbc;

    public record TestResult(long leaderId, UUID authId, String email) {}

    public record Connection(
            UUID id,
            long teamId,
            UUID providerId,
            boolean active,
            int revision,
            boolean required,
            TestResult test) {}

    public record Binding(UUID authId, long userId, long teamId) {}

    public record Attempt(
            String hash,
            UUID connectionId,
            int revision,
            Long originalUserId,
            Instant createdAt,
            Instant expiresAt) {}

    private static final RowMapper<Connection> CONNECTION =
            (rs, n) ->
                    new Connection(
                            rs.getObject("id", UUID.class),
                            rs.getLong("team_id"),
                            rs.getObject("provider_id", UUID.class),
                            rs.getBoolean("active"),
                            rs.getInt("revision"),
                            rs.getBoolean("required"),
                            rs.getObject("tested_auth_id") == null
                                            || rs.getObject("tested_by") == null
                                    ? null
                                    : new TestResult(
                                            rs.getLong("tested_by"),
                                            rs.getObject("tested_auth_id", UUID.class),
                                            rs.getString("tested_email")));
    private static final RowMapper<Binding> BINDING =
            (rs, n) ->
                    new Binding(
                            rs.getObject("auth_id", UUID.class),
                            rs.getLong("user_id"),
                            rs.getLong("team_id"));

    public Optional<Connection> connection(UUID id) {
        return jdbc
                .query(
                        "select * from stirling_pdf.company_sso_connections where id = ? and provider_id is not null",
                        CONNECTION,
                        id)
                .stream()
                .findFirst();
    }

    /** Exact matches only. Supabase enforces uniqueness on lower(domain) across providers. */
    public Optional<UUID> discover(String domain) {
        return jdbc
                .queryForList(
                        """
                select c.id from auth.sso_domains d
                join auth.sso_providers p on p.id=d.sso_provider_id
                join stirling_pdf.company_sso_connections c on c.provider_id=p.id
                where lower(d.domain)=? and c.active and p.disabled is not true
                """,
                        UUID.class,
                        domain)
                .stream()
                .findFirst();
    }

    /** Only settings for an active connection expose its configured email domains to leaders. */
    public List<String> discoveryDomains(UUID providerId) {
        return jdbc.queryForList(
                """
                select lower(d.domain) from auth.sso_domains d
                join auth.sso_providers p on p.id=d.sso_provider_id
                where p.id=? and p.disabled is not true order by lower(d.domain)
                """,
                String.class,
                providerId);
    }

    /**
     * Call after locking the teams. PostgreSQL rechecks the workspace after any wait on a
     * concurrent move, even if Hibernate still holds the earlier user snapshot.
     */
    public boolean lockWorkspace(long userId, Long expectedTeamId) {
        return !jdbc.queryForList(
                        """
                        select user_id from stirling_pdf.users
                        where user_id=? and team_id is not distinct from ? for no key update
                        """,
                        Long.class,
                        userId,
                        expectedTeamId)
                .isEmpty();
    }

    public Optional<Connection> team(long id) {
        return jdbc
                .query(
                        "select * from stirling_pdf.company_sso_connections where team_id = ? and provider_id is not null",
                        CONNECTION,
                        id)
                .stream()
                .findFirst();
    }

    /** Only the issuer is needed for display. The original XML stays in Supabase Auth. */
    public Optional<String> providerEntityId(UUID providerId) {
        return jdbc
                .queryForList(
                        "select entity_id from auth.saml_providers where sso_provider_id = ?",
                        String.class,
                        providerId)
                .stream()
                .findFirst();
    }

    /** Supabase stores the SAML subject in provider_id. The JWT subject is the Auth user UUID. */
    public boolean hasNonEmailSubject(UUID authId, UUID providerId) {
        return Boolean.TRUE.equals(
                jdbc.queryForObject(
                        """
                        select exists (
                            select 1 from auth.identities i
                            join auth.users u on u.id=i.user_id and u.deleted_at is null
                            where i.user_id = ? and provider = ?
                              and btrim(provider_id) <> ''
                              and btrim(provider_id) !~ '^[^@[:space:]]+@[^@[:space:]]+$'
                        )
                        """,
                        Boolean.class,
                        authId,
                        "sso:" + providerId));
    }

    public Optional<Binding> binding(UUID authId) {
        return jdbc
                .query(
                        "select * from stirling_pdf.company_sso_bindings where auth_id = ?",
                        BINDING,
                        authId)
                .stream()
                .findFirst();
    }

    public Optional<Binding> userBinding(long userId) {
        return jdbc
                .query(
                        "select * from stirling_pdf.company_sso_bindings where user_id = ?",
                        BINDING,
                        userId)
                .stream()
                .findFirst();
    }

    /** Commit the recovery key and retire all prior tests before contacting Supabase. */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public Connection reserveDraft(long teamId) {
        return jdbc
                .query(
                        """
                        insert into stirling_pdf.company_sso_connections as c (id,team_id,revision)
                        values (?,?,1) on conflict (team_id) do update set
                            revision=c.revision+1, tested_by=null, tested_auth_id=null, tested_email=null
                        where not c.active returning *
                        """,
                        CONNECTION,
                        UUID.randomUUID(),
                        teamId)
                .stream()
                .findFirst()
                .orElseThrow(
                        () ->
                                new CompanySsoException(
                                        "CONNECTION_ACTIVE",
                                        "Contact support to change an active SSO connection."));
    }

    /** Blocks newer tests and saves until this revision's provider write completes. */
    public void lockDraft(Connection draft) {
        if (jdbc.queryForList(
                        """
                        select id from stirling_pdf.company_sso_connections
                        where id=? and revision=? and not active for update
                        """,
                        UUID.class,
                        draft.id(),
                        draft.revision())
                .isEmpty())
            throw new CompanySsoException("CONNECTION_CHANGED", "Reload settings and try again.");
    }

    /**
     * Only the team's reserved resource ID can identify a provider after a lost create response.
     */
    public Optional<UUID> createdProvider(String resourceId) {
        return jdbc
                .queryForList(
                        """
                        select p.id from auth.sso_providers p where p.resource_id=?
                        and not exists (select 1 from stirling_pdf.company_sso_connections c where c.provider_id=p.id)
                        """,
                        UUID.class,
                        resourceId)
                .stream()
                .findFirst();
    }

    public void save(Connection draft, UUID providerId) {
        if (jdbc.update(
                        """
                        update stirling_pdf.company_sso_connections set provider_id=?, revision=revision+1
                        where id=? and revision=? and not active
                        """,
                        providerId,
                        draft.id(),
                        draft.revision())
                != 1)
            throw new CompanySsoException("CONNECTION_CHANGED", "Reload settings and try again.");
    }

    @Scheduled(fixedDelay = 60000)
    public void deleteExpiredAttempts() {
        jdbc.update(
                """
                delete from stirling_pdf.company_sso_attempts where token_hash in (
                    select token_hash from stirling_pdf.company_sso_attempts
                    where expires_at <= now() order by expires_at limit 1000 for update skip locked
                )
                """);
    }

    public void start(String hash, Connection c, Long originalUserId, Instant now) {
        // A failed retry must not leave a previous test or another tab's confirmation valid.
        if (!c.active()
                && jdbc.update(
                                """
                    update stirling_pdf.company_sso_connections
                    set revision=revision+1, tested_by=null, tested_auth_id=null, tested_email=null
                    where id=? and revision=? and not active
                    """,
                                c.id(),
                                c.revision())
                        != 1)
            throw new CompanySsoException("ATTEMPT_EXPIRED", "Reload settings and test again.");
        jdbc.update(
                """
                insert into stirling_pdf.company_sso_attempts
                (token_hash,connection_id,revision,original_user_id,created_at,expires_at) values (?,?,?,?,?,?)
                """,
                hash,
                c.id(),
                c.active() ? c.revision() : c.revision() + 1,
                originalUserId,
                Timestamp.from(now),
                Timestamp.from(now.plusSeconds(600)));
    }

    /**
     * Must be called within a transaction; serialises verify/connect/complete on the same attempt.
     */
    public Attempt lockAttempt(String hash) {
        return jdbc
                .query(
                        "select * from stirling_pdf.company_sso_attempts where token_hash = ? for update",
                        (rs, n) ->
                                new Attempt(
                                        rs.getString("token_hash"),
                                        rs.getObject("connection_id", UUID.class),
                                        rs.getInt("revision"),
                                        rs.getObject("original_user_id", Long.class),
                                        rs.getTimestamp("created_at").toInstant(),
                                        rs.getTimestamp("expires_at").toInstant()),
                        hash)
                .stream()
                .findFirst()
                .orElseThrow(
                        () ->
                                new CompanySsoException(
                                        "ATTEMPT_EXPIRED", "Start company sign-in again."));
    }

    public void bind(UUID authId, long userId, long teamId) {
        jdbc.update(
                "insert into stirling_pdf.company_sso_bindings(auth_id,user_id,team_id) values (?,?,?)",
                authId,
                userId,
                teamId);
    }

    public void admit(UUID sessionId, long userId, long teamId, long membershipId) {
        jdbc.update(
                "insert into stirling_pdf.company_sso_sessions(session_id,user_id,team_id,membership_id) values (?,?,?,?)",
                sessionId,
                userId,
                teamId,
                membershipId);
    }

    public boolean sessionUsed(UUID sessionId) {
        return Boolean.TRUE.equals(
                jdbc.queryForObject(
                        "select exists(select 1 from stirling_pdf.company_sso_sessions where session_id=?)",
                        Boolean.class,
                        sessionId));
    }

    public boolean admitted(UUID sessionId, long userId, long membershipId) {
        return Boolean.TRUE.equals(
                jdbc.queryForObject(
                        """
                        select exists(select 1 from stirling_pdf.company_sso_sessions s
                            join stirling_pdf.company_sso_bindings b using (team_id, user_id)
                            join auth.users u on u.id=b.auth_id and u.deleted_at is null
                            where s.session_id=? and s.user_id=? and s.membership_id=?)
                        """,
                        Boolean.class,
                        sessionId,
                        userId,
                        membershipId));
    }

    public void tested(Connection c, UUID sessionId, TestResult result) {
        jdbc.update(
                "insert into stirling_pdf.company_sso_sessions(session_id,user_id,team_id) values (?,?,?)",
                sessionId,
                result.leaderId(),
                c.teamId());
        if (jdbc.update(
                        """
                update stirling_pdf.company_sso_connections set tested_by=?, tested_auth_id=?, tested_email=?
                where id=? and revision=? and not active
                """,
                        result.leaderId(),
                        result.authId(),
                        result.email(),
                        c.id(),
                        c.revision())
                != 1)
            throw new CompanySsoException("ATTEMPT_EXPIRED", "Reload settings and test again.");
    }

    public void activate(Connection c) {
        if (jdbc.update(
                        """
                update stirling_pdf.company_sso_connections set active=true, revision=revision+1,
                tested_by=null, tested_auth_id=null, tested_email=null
                where id=? and revision=? and not active
                """,
                        c.id(),
                        c.revision())
                != 1)
            throw new CompanySsoException("TEST_REQUIRED", "Reload settings and test again.");
    }

    public void setRequired(Connection connection, boolean required) {
        if (jdbc.update(
                        """
                update stirling_pdf.company_sso_connections set required=?, revision=revision+1
                where id=? and revision=? and active
                """,
                        required,
                        connection.id(),
                        connection.revision())
                != 1)
            throw new CompanySsoException("CONNECTION_CHANGED", "Reload your SSO settings.");
    }

    public void consume(String hash) {
        jdbc.update("delete from stirling_pdf.company_sso_attempts where token_hash=?", hash);
    }

    /** A binding survives removal, so only current members count as connected. */
    public long countConnectedUsers(long teamId) {
        return jdbc.queryForObject(
                """
                select count(*) from stirling_pdf.company_sso_bindings b
                join stirling_pdf.team_memberships m using (team_id, user_id)
                where b.team_id=?
                """,
                Long.class,
                teamId);
    }
}
