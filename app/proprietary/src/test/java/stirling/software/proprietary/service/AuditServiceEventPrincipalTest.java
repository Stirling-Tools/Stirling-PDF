package stirling.software.proprietary.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.mock;

import org.junit.jupiter.api.Test;
import org.springframework.boot.actuate.audit.AuditEventRepository;
import org.springframework.mock.web.MockHttpServletRequest;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.proprietary.audit.AuditContext;
import stirling.software.proprietary.config.AuditConfigurationProperties;

class AuditServiceEventPrincipalTest {

    private final AuditService service =
            new AuditService(
                    mock(AuditEventRepository.class),
                    new AuditConfigurationProperties(new ApplicationProperties()),
                    true,
                    null,
                    null);

    @Test
    void anonymousRequestTakesTheNamedAccount() {
        MockHttpServletRequest req = new MockHttpServletRequest();
        req.setAttribute(AuditContext.REQ_ATTR_PRINCIPAL, "alice");

        assertEquals("alice", service.resolveEventPrincipal("anonymousUser", req));
        assertEquals("alice", service.resolveEventPrincipal(null, req));
    }

    @Test
    void authenticatedRequestKeepsItsOwnPrincipal() {
        MockHttpServletRequest req = new MockHttpServletRequest();
        req.setAttribute(AuditContext.REQ_ATTR_PRINCIPAL, "alice");

        assertEquals("bob", service.resolveEventPrincipal("bob", req));
    }

    @Test
    void nothingNamedLeavesThePrincipalAlone() {
        MockHttpServletRequest blank = new MockHttpServletRequest();
        blank.setAttribute(AuditContext.REQ_ATTR_PRINCIPAL, "  ");

        assertEquals("anonymousUser", service.resolveEventPrincipal("anonymousUser", blank));
        assertEquals(
                "anonymousUser",
                service.resolveEventPrincipal("anonymousUser", new MockHttpServletRequest()));
        assertEquals("anonymousUser", service.resolveEventPrincipal("anonymousUser", null));
    }
}
