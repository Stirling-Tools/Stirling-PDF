package stirling.software.proprietary.model;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.event.Event;
import jakarta.inject.Inject;
import jakarta.persistence.PostPersist;

/** Publishes {@link TeamCreatedEvent} on insert; Spring bridges the publisher via a static. */
@ApplicationScoped
public class TeamEntityListener {

    private static Event<Object> publisher;

    @Inject
    void setPublisher(Event<Object> applicationEventPublisher) {
        TeamEntityListener.publisher = applicationEventPublisher;
    }

    @PostPersist
    public void onCreate(Team team) {
        if (publisher != null) {
            publisher.fire(new TeamCreatedEvent(team.getId(), team.getName()));
        }
    }
}
