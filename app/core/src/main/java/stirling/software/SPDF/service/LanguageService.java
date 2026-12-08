package stirling.software.SPDF.service;

import java.io.IOException;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;
import java.util.stream.Collectors;

import jakarta.enterprise.context.ApplicationScoped;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.io.PathMatchingResourcePatternResolver;
import stirling.software.common.io.Resource;
import stirling.software.common.model.ApplicationProperties;

@ApplicationScoped
@Slf4j
public class LanguageService {

    private final ApplicationProperties applicationProperties;
    private final PathMatchingResourcePatternResolver resourcePatternResolver =
            new PathMatchingResourcePatternResolver();

    public LanguageService(ApplicationProperties applicationProperties) {
        this.applicationProperties = applicationProperties;
    }

    public Set<String> getSupportedLanguages() {
        try {
            Resource[] resources = getResourcesFromPattern("classpath*:messages_*.properties");

            return Arrays.stream(resources)
                    .map(Resource::getFilename)
                    .filter(
                            filename ->
                                    filename != null
                                            && filename.startsWith("messages_")
                                            && filename.endsWith(".properties"))
                    .map(filename -> filename.replace("messages_", "").replace(".properties", ""))
                    .filter(
                            languageCode -> {
                                Set<String> allowedLanguages =
                                        new HashSet<>(applicationProperties.getUi().getLanguages());
                                // Empty list means all languages are allowed (no filtering)
                                // Non-empty list acts as a strict whitelist
                                return allowedLanguages.isEmpty()
                                        || allowedLanguages.contains(languageCode);
                            })
                    .collect(Collectors.toSet());

        } catch (IOException e) {
            log.error("Error retrieving supported languages", e);
            return new HashSet<>();
        }
    }

    // Protected method to allow overriding in tests
    protected Resource[] getResourcesFromPattern(String pattern) throws IOException {
        return resourcePatternResolver.getResources(pattern);
    }
}
