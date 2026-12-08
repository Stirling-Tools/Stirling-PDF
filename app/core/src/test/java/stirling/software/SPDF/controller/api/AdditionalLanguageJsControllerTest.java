package stirling.software.SPDF.controller.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;

import java.io.PrintWriter;
import java.io.StringWriter;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

import org.junit.jupiter.api.Test;

import jakarta.servlet.http.HttpServletResponse;

import stirling.software.SPDF.service.LanguageService;

class AdditionalLanguageJsControllerTest {

    private static String render(LanguageService lang, HttpServletResponse response)
            throws Exception {
        StringWriter body = new StringWriter();
        when(response.getWriter()).thenReturn(new PrintWriter(body));
        new AdditionalLanguageJsController(lang).generateAdditionalLanguageJs(response);
        return body.toString();
    }

    @Test
    void returnsJsWithSupportedLanguagesAndFunction() throws Exception {
        LanguageService lang = mock(LanguageService.class);
        // LinkedHashSet for deterministic order in the array
        when(lang.getSupportedLanguages())
                .thenReturn(new LinkedHashSet<>(List.of("de_DE", "en_US")));
        HttpServletResponse response = mock(HttpServletResponse.class);

        String body = render(lang, response);

        verify(response).setContentType("application/javascript");
        assertThat(body).contains("const supportedLanguages = [\"de_DE\",\"en_US\"];");
        assertThat(body).contains("function getDetailedLanguageCode()");
        assertThat(body).contains("return \"en_US\";");
        verify(lang, times(1)).getSupportedLanguages();
    }

    @Test
    void emptySupportedLanguagesYieldsEmptyArray() throws Exception {
        LanguageService lang = mock(LanguageService.class);
        when(lang.getSupportedLanguages()).thenReturn(Set.of());
        HttpServletResponse response = mock(HttpServletResponse.class);

        String body = render(lang, response);

        verify(response).setContentType("application/javascript");
        assertThat(body).contains("const supportedLanguages = [];");
    }
}
