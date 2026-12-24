package stirling.software.saas.sso;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;

class CompanySsoControllerTest {
    @Test
    void activationAndBothPolicyChangesRequireExplicitConfirmation() {
        var service = mock(CompanySsoService.class);
        var controller =
                new CompanySsoController(
                        service, mock(JwtDecoder.class), mock(CompanySsoRateLimiter.class));
        var request = new CompanySsoController.ConfirmRequest(UUID.randomUUID(), 1, false);
        assertThatThrownBy(() -> controller.activate("Bearer test", request))
                .hasMessageContaining("Confirm");
        assertThatThrownBy(() -> controller.requireSso("Bearer test", request))
                .hasMessageContaining("Confirm");
        assertThatThrownBy(() -> controller.makeOptional("Bearer test", request))
                .hasMessageContaining("Confirm");
        verifyNoInteractions(service);
    }

    @Test
    void incompleteOrWrongAudienceTokensNeverReachTheCeremony() {
        var service = mock(CompanySsoService.class);
        var decoder = mock(JwtDecoder.class);
        var controller =
                new CompanySsoController(service, decoder, mock(CompanySsoRateLimiter.class));
        for (var token :
                List.of(
                        Jwt.withTokenValue("test")
                                .header("alg", "RS256")
                                .claim("role", "authenticated")
                                .build(),
                        Jwt.withTokenValue("test")
                                .header("alg", "RS256")
                                .audience(List.of("other"))
                                .claim("session_id", UUID.randomUUID().toString())
                                .subject(UUID.randomUUID().toString())
                                .claim("role", "authenticated")
                                .build(),
                        Jwt.withTokenValue("test")
                                .header("alg", "RS256")
                                .audience(List.of("authenticated"))
                                .subject(UUID.randomUUID().toString())
                                .claim("role", "authenticated")
                                .build())) {
            when(decoder.decode("test")).thenReturn(token);
            assertThatThrownBy(() -> controller.settings("Bearer test"))
                    .isInstanceOf(CompanySsoException.class);
        }
        verifyNoInteractions(service);
    }
}
