package stirling.software.saas.controller;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.ResponseEntity;

class OpenAiAppsChallengeControllerTest {

    @Test
    void servesTrimmedTokenAsPlainText() {
        ResponseEntity<String> response =
                new OpenAiAppsChallengeController(java.util.Optional.of(" token-123 \n"))
                        .challenge();

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(response.getHeaders().getContentType()).isEqualTo(MediaType.TEXT_PLAIN);
        assertThat(response.getBody()).isEqualTo("token-123");
    }

    @Test
    void unsetTokenIsNotFound() {
        assertThat(new OpenAiAppsChallengeController(java.util.Optional.of("")).challenge().getStatusCode())
                .isEqualTo(HttpStatus.NOT_FOUND);
    }
}
