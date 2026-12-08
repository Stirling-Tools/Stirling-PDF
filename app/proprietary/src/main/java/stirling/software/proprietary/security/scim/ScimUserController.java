package stirling.software.proprietary.security.scim;

import java.net.URI;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.jboss.resteasy.reactive.RestPath;
import org.jboss.resteasy.reactive.RestQuery;

import io.quarkus.arc.properties.UnlessBuildProperty;

import jakarta.transaction.Transactional;
import jakarta.ws.rs.DELETE;
import jakarta.ws.rs.DefaultValue;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.PATCH;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.PUT;
import jakarta.ws.rs.Path;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.annotations.api.HiddenApi;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.enumeration.Role;
import stirling.software.common.security.PreAuthorize;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.ResponseEntity;
import stirling.software.common.web.ResponseStatusException;
import stirling.software.common.web.ServletUriComponentsBuilder;
import stirling.software.proprietary.security.config.EnterpriseEndpoint;
import stirling.software.proprietary.security.database.repository.UserRepository;
import stirling.software.proprietary.security.model.AuthenticationType;
import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.security.model.exception.UserLimitExceededException;
import stirling.software.proprietary.security.service.SaveUserRequest;
import stirling.software.proprietary.security.service.UserService;

/** SCIM 2.0 user provisioning (RFC 7644) for identity providers such as Okta and Entra ID. */
@HiddenApi
@EnterpriseEndpoint
@UnlessBuildProperty(name = "stirling.flavor", stringValue = "saas", enableIfMissing = true)
@stirling.software.common.annotations.HttpEndpoint
@Path("/api/v1/scim/v2/Users")
@PreAuthorize("hasAuthority('" + ScimTokenFilter.AUTHORITY + "')")
@Slf4j
@RequiredArgsConstructor
public class ScimUserController {

    private static final String USER = "urn:ietf:params:scim:schemas:core:2.0:User";
    private static final String LIST = "urn:ietf:params:scim:api:messages:2.0:ListResponse";
    private static final String ERROR = "urn:ietf:params:scim:api:messages:2.0:Error";
    private static final Pattern FILTER =
            Pattern.compile("userName eq \"([^\"]*)\"", Pattern.CASE_INSENSITIVE);

    private final UserService userService;
    private final UserRepository userRepository;
    private final ApplicationProperties.Security security;

    @GET
    public Map<String, Object> list(
            @RestQuery String filter,
            @RestQuery @DefaultValue("1") int startIndex,
            @RestQuery @DefaultValue("100") int count) {
        List<User> users;
        if (filter == null) {
            users = userRepository.findAll();
        } else {
            Matcher match = FILTER.matcher(filter.trim());
            if (!match.matches()) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unsupported filter");
            }
            users = userService.findByUsernameIgnoreCase(match.group(1)).stream().toList();
        }
        List<User> visible =
                users.stream().filter(u -> !hasRole(u, Role.INTERNAL_API_USER)).toList();
        List<Map<String, Object>> page =
                visible.stream()
                        .skip(Math.max(startIndex, 1) - 1L)
                        .limit(Math.max(count, 0))
                        .map(this::toScim)
                        .toList();
        return Map.of(
                "schemas", List.of(LIST),
                "totalResults", visible.size(),
                "startIndex", Math.max(startIndex, 1),
                "itemsPerPage", page.size(),
                "Resources", page);
    }

    @GET
    @Path("/{id}")
    public Map<String, Object> get(@RestPath long id) {
        return toScim(find(id));
    }

    @POST
    public ResponseEntity<Map<String, Object>> create(Map<String, Object> body) throws Exception {
        if (!(attr(body, "userName") instanceof String userName) || userName.isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "userName is required");
        }
        if (userService.usernameExistsIgnoreCase(userName)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "userName already exists");
        }
        if (!userService.isUsernameValid(userName)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid userName");
        }
        User user =
                userService.saveUserCore(
                        SaveUserRequest.builder()
                                .username(userName)
                                .authenticationType(
                                        Boolean.TRUE.equals(security.getSaml2().getEnabled())
                                                ? AuthenticationType.SAML2
                                                : AuthenticationType.OAUTH2)
                                .enabled(
                                        !"false"
                                                .equalsIgnoreCase(
                                                        String.valueOf(attr(body, "active"))))
                                .build());
        log.info("SCIM created user {}", userName);
        return ResponseEntity.created(location(user)).body(toScim(user));
    }

    @PUT
    @Path("/{id}")
    @Transactional(rollbackOn = Exception.class)
    public Map<String, Object> replace(@RestPath long id, Map<String, Object> body)
            throws Exception {
        return toScim(apply(findModifiable(id), body));
    }

    // One transaction so a failing operation rolls back the ones before it.
    @PATCH
    @Path("/{id}")
    @Transactional(rollbackOn = Exception.class)
    public Map<String, Object> patch(@RestPath long id, Map<String, Object> body) throws Exception {
        User user = findModifiable(id);
        if (!(attr(body, "Operations") instanceof List<?> operations) || operations.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Operations is required");
        }
        for (Object item : operations) {
            Map<?, ?> op = (Map<?, ?>) item;
            Object path = op.get("path");
            String kind = String.valueOf(op.get("op")).toLowerCase(Locale.ROOT);
            if (!Set.of("add", "replace", "remove").contains(kind)) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unsupported op");
            }
            if (kind.equals("remove")) {
                if (path == null || Set.of("username", "active").contains(lower(path))) {
                    throw new ResponseStatusException(
                            HttpStatus.BAD_REQUEST, "userName and active cannot be removed");
                }
                continue;
            }
            // Okta omits the path and sends an attribute map; Entra names the attribute in path.
            user =
                    apply(
                            user,
                            path == null
                                    ? (Map<?, ?>) op.get("value")
                                    : Collections.singletonMap(path, op.get("value")));
        }
        return toScim(user);
    }

    @DELETE
    @Path("/{id}")
    public ResponseEntity<Void> delete(@RestPath long id) throws Exception {
        User user = findModifiable(id);
        if (security.isScimDeleteRemovesUser()) {
            userService.deleteUser(user.getUsername());
            log.info("SCIM deleted user {}", user.getUsername());
        } else {
            apply(user, Map.of("active", false));
        }
        return ResponseEntity.noContent().build();
    }

    public ResponseEntity<Map<String, Object>> error(ResponseStatusException e) {
        return ResponseEntity.status(e.getStatusCode())
                .body(
                        Map.of(
                                "schemas", List.of(ERROR),
                                "status", String.valueOf(e.getStatusCode().value()),
                                "detail", String.valueOf(e.getReason())));
    }

    @org.jboss.resteasy.reactive.server.ServerExceptionMapper(ResponseStatusException.class)
    public jakarta.ws.rs.core.Response errorMapping(ResponseStatusException e) {
        return stirling.software.common.web.ExceptionResponses.toResponse(error(e), 200);
    }

    public ResponseEntity<Map<String, Object>> rejected(RuntimeException e) {
        HttpStatus status =
                e instanceof UserLimitExceededException
                        ? HttpStatus.FORBIDDEN
                        : HttpStatus.BAD_REQUEST;
        return error(new ResponseStatusException(status, e.getMessage()));
    }

    @org.jboss.resteasy.reactive.server.ServerExceptionMapper({
        UserLimitExceededException.class,
        IllegalArgumentException.class
    })
    public jakarta.ws.rs.core.Response rejectedMapping(RuntimeException e) {
        return stirling.software.common.web.ExceptionResponses.toResponse(rejected(e), 200);
    }

    private User apply(User user, Map<?, ?> attrs) throws Exception {
        if (attrs == null) return user;
        Object userName = attr(attrs, "userName");
        if (userName != null && !userName.toString().equals(user.getUsername())) {
            if (userService.isUsernameTakenByOtherUser(userName.toString(), user.getId())) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "userName already exists");
            }
            log.info("SCIM renamed user {} to {}", user.getUsername(), userName);
            userService.changeUsername(user, userName.toString());
        }
        Object active = attr(attrs, "active");
        boolean enable =
                active == null ? user.isEnabled() : Boolean.parseBoolean(active.toString());
        if (enable != user.isEnabled()) {
            userService.changeUserEnabled(user, enable);
            if (!enable) userService.invalidateUserSessions(user.getUsername());
            log.info("SCIM set user {} active={}", user.getUsername(), enable);
        }
        return user;
    }

    private User find(long id) {
        return userRepository
                .findById(id)
                .filter(u -> !hasRole(u, Role.INTERNAL_API_USER))
                .orElseThrow(
                        () -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));
    }

    // A leaked SCIM token must not be able to take over or lock out admin accounts.
    private User findModifiable(long id) {
        User user = find(id);
        if (hasRole(user, Role.ADMIN)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "SCIM cannot modify admins");
        }
        return user;
    }

    // SCIM attribute names are case-insensitive (RFC 7643).
    private static Object attr(Map<?, ?> attrs, String name) {
        return attrs.entrySet().stream()
                .filter(e -> name.equalsIgnoreCase(String.valueOf(e.getKey())))
                .findFirst()
                .map(Map.Entry::getValue)
                .orElse(null);
    }

    private static String lower(Object value) {
        return String.valueOf(value).toLowerCase(Locale.ROOT);
    }

    private static URI location(User user) {
        return ServletUriComponentsBuilder.fromCurrentContextPath()
                .path("/api/v1/scim/v2/Users/{id}")
                .buildAndExpand(user.getId())
                .toUri();
    }

    private static boolean hasRole(User user, Role role) {
        return user.getAuthorities().stream()
                .anyMatch(a -> role.getRoleId().equals(a.getAuthority()));
    }

    private Map<String, Object> toScim(User user) {
        return Map.of(
                "schemas", List.of(USER),
                "id", String.valueOf(user.getId()),
                "userName", user.getUsername(),
                "active", user.isEnabled(),
                "meta", Map.of("resourceType", "User", "location", location(user).toString()));
    }
}
