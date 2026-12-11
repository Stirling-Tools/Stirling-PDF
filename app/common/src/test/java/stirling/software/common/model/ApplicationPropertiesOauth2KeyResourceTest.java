package stirling.software.common.model;

import static org.junit.jupiter.api.Assertions.*;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

import org.junit.jupiter.api.Test;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.Resource;

class ApplicationPropertiesOauth2KeyResourceTest {

    private static final String PEM =
            "-----BEGIN PRIVATE KEY-----\nTUlJRXZnSUJBREFOQmdrcWhraUc5dzBC\n-----END PRIVATE KEY-----\n";

    @Test
    void blankKeyIsUnset() {
        var oauth2 = new ApplicationProperties.Security.OAUTH2();
        assertNull(oauth2.getIdTokenDecryptionKey());
        oauth2.setIdTokenDecryptionKey("  ");
        assertNull(oauth2.getIdTokenDecryptionKey());
    }

    @Test
    void inlinePemIsReadInMemoryAndNeverDescribedWithTheKey() throws Exception {
        var oauth2 = new ApplicationProperties.Security.OAUTH2();
        oauth2.setIdTokenDecryptionKey("\n" + PEM);

        Resource resource = oauth2.getIdTokenDecryptionKey();

        assertInstanceOf(ByteArrayResource.class, resource);
        assertEquals(
                PEM.strip(), new String(resource.getContentAsByteArray(), StandardCharsets.UTF_8));
        assertFalse(resource.getDescription().contains("BEGIN"));
        assertFalse(resource.getDescription().contains("TUlJRX"));
    }

    @Test
    void classpathAndFilePathsStillWork() throws Exception {
        var oauth2 = new ApplicationProperties.Security.OAUTH2();
        oauth2.setIdTokenDecryptionKey("classpath:saml/dummy.txt");
        assertTrue(oauth2.getIdTokenDecryptionKey().exists());

        Path tmp = Files.createTempFile("spdf-idtoken-", ".pem");
        Files.writeString(tmp, PEM);
        oauth2.setIdTokenDecryptionKey(tmp.toString());
        assertEquals(tmp.toFile(), oauth2.getIdTokenDecryptionKey().getFile());
    }
}
