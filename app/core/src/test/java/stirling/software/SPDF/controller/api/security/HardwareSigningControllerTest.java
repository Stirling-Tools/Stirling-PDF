package stirling.software.SPDF.controller.api.security;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.Locale;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.springframework.context.MessageSource;
import org.springframework.core.env.Environment;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import stirling.software.SPDF.exception.GlobalExceptionHandler;
import stirling.software.SPDF.exception.HardwareTokenException;
import stirling.software.SPDF.service.HardwareKeyStoreService;

class HardwareSigningControllerTest {

    /** The frontend tells a wrong PIN from other failures only by this field. */
    @ParameterizedTest
    @EnumSource(HardwareTokenException.Code.class)
    void aFailedTokenLoginAnswersWithItsCode(HardwareTokenException.Code code) throws Exception {
        HardwareKeyStoreService service = mock(HardwareKeyStoreService.class);
        when(service.listPkcs11Certificates(anyString(), any(), any()))
                .thenThrow(new HardwareTokenException(code, "The token rejected the login."));
        MessageSource messages = mock(MessageSource.class);
        when(messages.getMessage(anyString(), any(), anyString(), any(Locale.class)))
                .thenAnswer(invocation -> invocation.getArgument(2));
        MockMvc mvc =
                MockMvcBuilders.standaloneSetup(new HardwareSigningController(service))
                        .setControllerAdvice(
                                new GlobalExceptionHandler(messages, mock(Environment.class)))
                        .build();

        mvc.perform(
                        post("/api/v1/security/cert-sign/hardware/pkcs11-certificates")
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(
                                        "{\"libraryPath\":\"/usr/lib/opensc-pkcs11.so\","
                                                + "\"pin\":\"000000\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value(code.name()));
    }
}
