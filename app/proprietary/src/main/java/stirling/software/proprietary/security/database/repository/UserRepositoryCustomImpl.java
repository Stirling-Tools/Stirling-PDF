package stirling.software.proprietary.security.database.repository;

import java.util.Optional;

import org.hibernate.KeyType;
import org.hibernate.Session;

import jakarta.persistence.EntityManager;

import stirling.software.proprietary.data.ReadOnlyTransactional;
import stirling.software.proprietary.security.model.User;

/** See {@link UserRepositoryCustom}. */
@jakarta.enterprise.context.ApplicationScoped
class UserRepositoryCustomImpl implements UserRepositoryCustom {

    @jakarta.inject.Inject private EntityManager entityManager;

    @Override
    @ReadOnlyTransactional
    public Optional<User> findByUsernameNatural(String username) {
        return Optional.ofNullable(
                entityManager.unwrap(Session.class).find(User.class, username, KeyType.NATURAL));
    }
}
