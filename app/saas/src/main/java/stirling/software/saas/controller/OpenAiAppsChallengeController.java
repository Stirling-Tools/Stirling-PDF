package stirling.software.saas.controller;

import java.util.Optional;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.Path;
import org.eclipse.microprofile.config.inject.ConfigProperty;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.ResponseEntity;

/** Serves the OpenAI domain-verification token for our ChatGPT app listing, as bare text. */

@stirling.software.common.annotations.HttpEndpoint
@Path("")
public class OpenAiAppsChallengeController {

    public static final String PATH = "/.well-known/openai-apps-challenge";

    private final String token;

    public OpenAiAppsChallengeController(@ConfigProperty(name = "app.openai.apps-challenge") Optional<String> tokenOpt) {
        String token = tokenOpt.orElse("");
        this.token = token == null ? "" : token.trim();
    }

    @GET
    @Path(PATH)
    public ResponseEntity<String> challenge() {
        if (token.isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        return ResponseEntity.ok().contentType(MediaType.TEXT_PLAIN).body(token);
    }
}
