package stirling.software.common.web;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.URI;

import org.junit.jupiter.api.Test;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

class ProblemDetailJsonTest {

    private final JsonMapper mapper = JsonMapper.builder().build();

    @Test
    void defaultTypeIsLeftOutLikeSpring() {
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(HttpStatus.FORBIDDEN, "Access denied");

        JsonNode json = mapper.readTree(mapper.writeValueAsString(pd));

        assertThat(json.propertyNames()).containsExactly("detail", "status", "title");
        assertThat(json.get("status").asInt()).isEqualTo(403);
        assertThat(pd.getType()).isEqualTo(URI.create("about:blank"));
    }

    @Test
    void customTypeIsWrittenAndReadBack() {
        ProblemDetail pd = ProblemDetail.forStatus(400);
        pd.setType(URI.create("/errors/validation"));

        String text = mapper.writeValueAsString(pd);

        assertThat(mapper.readTree(text).get("type").asString()).isEqualTo("/errors/validation");
        assertThat(mapper.readValue(text, ProblemDetail.class).getType())
                .isEqualTo(URI.create("/errors/validation"));
    }
}
