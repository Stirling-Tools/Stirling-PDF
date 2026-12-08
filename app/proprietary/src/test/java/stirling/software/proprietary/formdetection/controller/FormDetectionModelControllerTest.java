package stirling.software.proprietary.formdetection.controller;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static stirling.software.proprietary.testsupport.forka.mvc.MockMvcRequestBuilders.delete;
import static stirling.software.proprietary.testsupport.forka.mvc.MockMvcRequestBuilders.get;
import static stirling.software.proprietary.testsupport.forka.mvc.MockMvcRequestBuilders.post;
import static stirling.software.proprietary.testsupport.forka.mvc.MockMvcResultMatchers.jsonPath;
import static stirling.software.proprietary.testsupport.forka.mvc.MockMvcResultMatchers.status;

import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.util.List;

import org.junit.jupiter.api.Test;
import org.mockito.Mockito;

import jakarta.annotation.security.RolesAllowed;

import stirling.software.common.web.MediaType;
import stirling.software.proprietary.formdetection.model.ModelStatusResponse;
import stirling.software.proprietary.formdetection.service.FormDetectionModelManager;
import stirling.software.proprietary.testsupport.forka.mvc.MockMvc;
import stirling.software.proprietary.testsupport.forka.mvc.MockMvcBuilders;

class FormDetectionModelControllerTest {

    private ModelStatusResponse notInstalled() {
        return new ModelStatusResponse(
                "not_installed", 0, "", List.of(), null, true, List.of(), true, true, null);
    }

    private MockMvc mvc(FormDetectionModelManager manager) {
        return MockMvcBuilders.standaloneSetup(new FormDetectionModelController(manager)).build();
    }

    @Test
    void statusReturnsJson() throws Exception {
        FormDetectionModelManager manager = Mockito.mock(FormDetectionModelManager.class);
        Mockito.when(manager.status()).thenReturn(notInstalled());

        mvc(manager)
                .perform(get("/api/v1/form/form-detection-model/status"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("not_installed"))
                .andExpect(jsonPath("$.writable").value(true));
    }

    @Test
    void installWithBlankModelIdReturns400() throws Exception {
        FormDetectionModelManager manager = Mockito.mock(FormDetectionModelManager.class);
        Mockito.when(manager.status()).thenReturn(notInstalled());

        mvc(manager)
                .perform(
                        post("/api/v1/form/form-detection-model/install")
                                .contentType(MediaType.APPLICATION_JSON)
                                .content("{\"modelId\":\"\"}"))
                .andExpect(status().isBadRequest());
    }

    @Test
    void installValidReturns202() throws Exception {
        FormDetectionModelManager manager = Mockito.mock(FormDetectionModelManager.class);
        Mockito.when(manager.status()).thenReturn(notInstalled());

        mvc(manager)
                .perform(
                        post("/api/v1/form/form-detection-model/install")
                                .contentType(MediaType.APPLICATION_JSON)
                                .content("{\"modelId\":\"ffdnet-s\"}"))
                .andExpect(status().isAccepted());
    }

    @Test
    void installWhileBusyReturns409() throws Exception {
        FormDetectionModelManager manager = Mockito.mock(FormDetectionModelManager.class);
        Mockito.when(manager.status()).thenReturn(notInstalled());
        Mockito.doThrow(new IllegalStateException("An install is already in progress"))
                .when(manager)
                .startInstall(Mockito.eq("ffdnet-s"));

        mvc(manager)
                .perform(
                        post("/api/v1/form/form-detection-model/install")
                                .contentType(MediaType.APPLICATION_JSON)
                                .content("{\"modelId\":\"ffdnet-s\"}"))
                .andExpect(status().isConflict());
    }

    @Test
    void deleteReturnsStatus() throws Exception {
        FormDetectionModelManager manager = Mockito.mock(FormDetectionModelManager.class);
        Mockito.when(manager.status()).thenReturn(notInstalled());

        mvc(manager)
                .perform(delete("/api/v1/form/form-detection-model"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("not_installed"));
    }

    @Test
    void everyModelLifecycleEndpointIsAdminOnly() {
        for (Method m : FormDetectionModelController.class.getDeclaredMethods()) {
            if (!Modifier.isPublic(m.getModifiers()) || m.isSynthetic()) {
                continue;
            }
            RolesAllowed rolesAllowed = m.getAnnotation(RolesAllowed.class);
            assertNotNull(rolesAllowed, m.getName() + "() must be admin-gated");
            assertEquals(List.of("ROLE_ADMIN"), List.of(rolesAllowed.value()), m.getName() + "()");
        }
    }
}
