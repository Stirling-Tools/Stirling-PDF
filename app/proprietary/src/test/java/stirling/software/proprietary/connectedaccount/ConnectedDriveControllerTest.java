package stirling.software.proprietary.connectedaccount;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.Optional;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.NullAndEmptySource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.web.server.ResponseStatusException;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.proprietary.integration.purview.protection.ProtectedPdfDetector;
import stirling.software.proprietary.integration.purview.protection.ProtectedPdfFixtures;
import stirling.software.proprietary.policy.microsoft.ConnectedDriveWriter;
import stirling.software.proprietary.security.model.User;

class ConnectedDriveControllerTest {

    @Test
    void anItemIdReplacesThatItem() {
        assertThat(ConnectedDriveController.target("d", "i", "\"e\"", "p", "x.pdf"))
                .isEqualTo(new ConnectedDriveWriter.Replace("d", "i", "\"e\""));
    }

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = " ")
    void aReplaceWithoutAVersionIsRefused(String eTag) {
        assertThatThrownBy(() -> ConnectedDriveController.target("d", "i", eTag, "p", "x.pdf"))
                .isInstanceOf(ResponseStatusException.class)
                .hasMessageContaining("eTag");
    }

    @Test
    void aFolderAndNameCreateAFileThatRenamesOnConflict() {
        assertThat(ConnectedDriveController.target("d", null, null, "p", " Report.pdf "))
                .isEqualTo(new ConnectedDriveWriter.Create("d", "p", "Report.pdf", true));
    }

    @ParameterizedTest
    @ValueSource(strings = {"../x.pdf", "a/b.pdf", "a\\b.pdf", "..", "."})
    void namesThatCouldEscapeTheFolderAreRefused(String name) {
        assertThatThrownBy(() -> ConnectedDriveController.target("d", null, null, "p", name))
                .isInstanceOf(ResponseStatusException.class);
    }

    @ParameterizedTest
    @CsvSource(
            nullValues = "null",
            value = {
                "'..', i, null, null",
                "'.', i, null, null",
                "d, '..', null, null",
                "d, '.', null, null",
                "d, null, '..', x.pdf",
                "d, null, '.', x.pdf"
            })
    void idsThatCouldLeaveTheGraphPathAreRefused(
            String driveId, String itemId, String parentId, String name) {
        assertThatThrownBy(
                        () ->
                                ConnectedDriveController.target(
                                        driveId, itemId, "\"e\"", parentId, name))
                .isInstanceOf(ResponseStatusException.class)
                .hasMessageContaining("invalid drive or item ID");
    }

    @ParameterizedTest
    @CsvSource(
            nullValues = "null",
            value = {"' ', i, null, null", "d, null, null, x.pdf"})
    void aDriveAndATargetAreRequired(String driveId, String itemId, String parentId, String name) {
        assertThatThrownBy(
                        () ->
                                ConnectedDriveController.target(
                                        driveId, itemId, null, parentId, name))
                .isInstanceOf(ResponseStatusException.class);
    }

    @Test
    void editorSavesCanBeTurnedOff() {
        ApplicationProperties properties = new ApplicationProperties();
        assertThat(ConnectedDriveController.editorSavesAllowed(properties)).isTrue();
        properties.getPremium().getProFeatures().getMicrosoft().setAllowEditorSaves(false);
        assertThat(ConnectedDriveController.editorSavesAllowed(properties)).isFalse();
    }

    @ParameterizedTest
    @CsvSource({"true, plain, 422", "true, purview, 200", "false, plain, 200"})
    void onlyASaveThatMustStayProtectedIsCheckedForPurview(
            boolean mustBeProtected, String upload, int status) throws Exception {
        ConnectedAccountService accounts = mock(ConnectedAccountService.class);
        ConnectedDriveWriter writer = mock(ConnectedDriveWriter.class);
        User user = mock(User.class);
        ConnectedAccount account = mock(ConnectedAccount.class);
        when(accounts.findOwned(user, 3L)).thenReturn(Optional.of(account));
        when(account.cloudProvider()).thenReturn(CloudProvider.MICROSOFT);
        when(writer.save(anyLong(), any(), any()))
                .thenReturn(mock(ConnectedDriveWriter.SavedItem.class));
        byte[] content =
                "purview".equals(upload)
                        ? ProtectedPdfFixtures.wrapper(
                                ProtectedPdfDetector.MICROSOFT_SUBTYPE, true, true)
                        : ProtectedPdfFixtures.plain();

        var response =
                new ConnectedDriveController(accounts, writer, new ApplicationProperties())
                        .save(
                                3L,
                                new MockMultipartFile("fileInput", content),
                                "d",
                                "i",
                                "\"e\"",
                                null,
                                null,
                                mustBeProtected,
                                user);

        assertThat(response.getStatusCode().value()).isEqualTo(status);
        verify(writer, times(status == 200 ? 1 : 0)).save(anyLong(), any(), any());
    }
}
