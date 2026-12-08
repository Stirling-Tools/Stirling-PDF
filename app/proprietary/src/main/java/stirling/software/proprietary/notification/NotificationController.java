package stirling.software.proprietary.notification;

import java.util.List;

import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;
import org.jboss.resteasy.reactive.RestPath;
import org.jboss.resteasy.reactive.RestQuery;

import jakarta.ws.rs.GET;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;

import lombok.RequiredArgsConstructor;

import stirling.software.common.annotations.api.HiddenApi;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.ResponseStatusException;
import stirling.software.proprietary.failure.FailureActionException;

/**
 * Open to any authenticated user: each source scopes its own rows. An action runs wherever the
 * document is, so the writes here are a client reporting a fix and a server-run action.
 */
@stirling.software.common.annotations.HttpEndpoint
@Path("/api/v1/notifications")
@HiddenApi
@RequiredArgsConstructor
@Tag(name = "Notifications", description = "Things worth telling the caller about")
public class NotificationController {

    /** How many notifications one read returns when the caller does not say: one panelful. */
    private static final int DEFAULT_LIMIT = 20;

    /** The most one read may return however large a limit the caller asks for. */
    private static final int MAX_LIMIT = 100;

    private final NotificationService notifications;

    @GET
    @Operation(
            summary = "List the caller's notifications",
            description =
                    "Newest first. Derived from the sources that produce them, so there is nothing"
                            + " to mark read here yet: the client tracks what it has shown.")
    public NotificationsResponse list(@RestQuery Integer limit) {
        int capped = Math.min(limit == null ? DEFAULT_LIMIT : Math.max(1, limit), MAX_LIMIT);
        return new NotificationsResponse(
                notifications.list(capped),
                notifications.callerReviewsTeam(),
                notifications.callerViewerKey());
    }

    @POST
    @Path("/{notificationId}/resolved")
    @Operation(
            summary = "Record that a client-side retry fixed what a notification was about",
            description =
                    "Takes the prefixed notification id, not the producing row's id. Not an action:"
                            + " nobody is offered a resolve button, and a recurrence brings the"
                            + " notification back.")
    public NotificationView resolved(@RestPath String notificationId) {
        try {
            return notifications.resolve(notificationId);
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, e.getMessage(), e);
        } catch (FailureActionException e) {
            throw new ResponseStatusException(
                    FailureActionException.statusOf(e.getReason()), e.getMessage(), e);
        }
    }

    @POST
    @Path("/{notificationId}/actions/{actionId}")
    @Operation(
            summary = "Run one of a notification's server-side actions",
            description =
                    "Takes the prefixed notification id, not the producing row's id. Only actions"
                            + " the row already offers this caller can be run; the producing"
                            + " service re-checks that, and the action authorises its own effects.")
    public NotificationView act(@RestPath String notificationId, @RestPath String actionId) {
        try {
            return notifications.act(notificationId, actionId);
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, e.getMessage(), e);
        } catch (FailureActionException e) {
            throw new ResponseStatusException(
                    FailureActionException.statusOf(e.getReason()), e.getMessage(), e);
        }
    }

    /** Wrapped so paging or a total can be added without breaking clients. */
    public record NotificationsResponse(
            List<NotificationView> notifications,
            boolean viewerReviewsTeam,
            /** Opaque; the client scopes its own read state on it. Empty means "cannot scope". */
            String viewerKey) {}
}
