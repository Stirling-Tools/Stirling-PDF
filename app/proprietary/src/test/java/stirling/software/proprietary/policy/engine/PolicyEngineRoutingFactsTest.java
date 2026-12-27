package stirling.software.proprietary.policy.engine;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

class PolicyEngineRoutingFactsTest {

    @Test
    void routesAProtectedResultOnItsReadableFactsButKeepsItsOwnLabel() {
        JsonMapper mapper = JsonMapper.builder().build();
        JsonNode wrapper =
                mapper.readTree(
                        "{\"document\":{\"filename\":\"a.pdf\",\"encrypted\":true},"
                                + "\"sensitivityLabel\":{\"name\":\"Confidential\"}}");
        JsonNode readable =
                mapper.readTree(
                        "{\"document\":{\"filename\":\"tmp.pdf\",\"encrypted\":false,"
                                + "\"pageCount\":3},\"classification\":{\"labels\":[\"invoice\"]}}");

        JsonNode facts = PolicyEngine.withReadableFacts(wrapper, readable);

        assertThat(facts.at("/classification/labels/0").asText()).isEqualTo("invoice");
        assertThat(facts.at("/document/pageCount").asInt()).isEqualTo(3);
        assertThat(facts.at("/document/filename").asText()).isEqualTo("a.pdf");
        assertThat(facts.at("/document/encrypted").asBoolean()).isTrue();
        assertThat(facts.at("/sensitivityLabel/name").asText()).isEqualTo("Confidential");
    }
}
