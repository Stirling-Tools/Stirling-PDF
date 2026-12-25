package stirling.software.saas.security;

import java.util.Set;

import org.hibernate.engine.spi.SessionFactoryImplementor;
import org.hibernate.event.service.spi.EventListenerRegistry;
import org.hibernate.event.spi.EventType;
import org.hibernate.event.spi.PostCommitDeleteEventListener;
import org.hibernate.event.spi.PostCommitInsertEventListener;
import org.hibernate.event.spi.PostCommitUpdateEventListener;
import org.hibernate.event.spi.PostDeleteEvent;
import org.hibernate.event.spi.PostInsertEvent;
import org.hibernate.event.spi.PostUpdateEvent;
import org.hibernate.persister.entity.EntityPersister;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

import jakarta.annotation.PostConstruct;
import jakarta.persistence.EntityManagerFactory;

import lombok.RequiredArgsConstructor;

import stirling.software.proprietary.cluster.valkey.ConditionalOnValkeyBackplane;
import stirling.software.proprietary.model.Team;
import stirling.software.proprietary.model.TeamMembership;
import stirling.software.proprietary.security.model.Authority;
import stirling.software.proprietary.security.model.User;

/** Forgets a remembered sign-in once a change to the account, its role or its team commits. */
@Component
@Profile("saas")
@ConditionalOnValkeyBackplane
@RequiredArgsConstructor
public class SignInCacheEviction
        implements PostCommitInsertEventListener,
                PostCommitUpdateEventListener,
                PostCommitDeleteEventListener {

    private final SignInCache cache;
    private final EntityManagerFactory entityManagerFactory;

    @PostConstruct
    void register() {
        EventListenerRegistry listeners =
                entityManagerFactory
                        .unwrap(SessionFactoryImplementor.class)
                        .getServiceRegistry()
                        .requireService(EventListenerRegistry.class);
        listeners.appendListeners(EventType.POST_COMMIT_INSERT, this);
        listeners.appendListeners(EventType.POST_COMMIT_UPDATE, this);
        listeners.appendListeners(EventType.POST_COMMIT_DELETE, this);
    }

    @Override
    public void onPostInsert(PostInsertEvent event) {
        changed(event.getEntity());
    }

    @Override
    public void onPostUpdate(PostUpdateEvent event) {
        changed(event.getEntity());
    }

    @Override
    public void onPostDelete(PostDeleteEvent event) {
        changed(event.getEntity());
    }

    private void changed(Object entity) {
        switch (entity) {
            case User user -> userChanged(user);
            case Authority role -> userChanged(role.getUser());
            // Moving someone between teams always changes a membership too
            case TeamMembership member -> userChanged(member.getUser());
            case Team team -> cache.teamChanged(team.getId());
            default -> {}
        }
    }

    private void userChanged(User user) {
        if (user != null) cache.userChanged(user.getId());
    }

    @Override
    public void onPostInsertCommitFailed(PostInsertEvent event) {}

    @Override
    public void onPostUpdateCommitFailed(PostUpdateEvent event) {}

    @Override
    public void onPostDeleteCommitFailed(PostDeleteEvent event) {}

    @Override
    public boolean requiresPostCommitHandling(EntityPersister persister) {
        Class<?> type = persister.getMappedClass();
        return Set.of(User.class, Authority.class, TeamMembership.class, Team.class).contains(type);
    }
}
