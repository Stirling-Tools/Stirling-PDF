package stirling.software.proprietary.testsupport.jpa;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestMethodOrder;

import jakarta.inject.Inject;

import stirling.software.proprietary.security.database.repository.UserRepository;
import stirling.software.proprietary.security.model.User;

/** The per-test transaction must really roll back JDBC work, or DB tests leak rows. */
@JpaTest
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class JpaTestHarnessTest {

    @Inject private UserRepository users;

    @Test
    @Order(1)
    void insertsInsideTheTestTransaction() {
        User user = new User();
        user.setUsername("rollback-probe");
        users.saveAndFlush(user);
        assertThat(users.findByUsernameIgnoreCase("rollback-probe")).isPresent();
    }

    @Test
    @Order(2)
    void previousInsertWasRolledBack() {
        assertThat(users.findByUsernameIgnoreCase("rollback-probe")).isEmpty();
        assertThat(users.count()).isZero();
    }
}
