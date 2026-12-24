package stirling.software.common.signing;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import stirling.software.common.model.ApplicationProperties;

class SignatureLevelPolicyTest {

    private static ApplicationProperties.Security.Signing settings(
            String defaultLevel, String minimumLevel) {
        ApplicationProperties.Security.Signing signing =
                new ApplicationProperties.Security.Signing();
        signing.setDefaultLevel(defaultLevel);
        signing.setMinimumLevel(minimumLevel);
        return signing;
    }

    @Test
    @DisplayName("the shipped settings sign at B-B, which needs no outbound calls")
    void defaultsToBaseline() {
        SignatureProfile profile =
                SignatureLevelPolicy.profile(
                        null, null, 0, new ApplicationProperties.Security.Signing());

        assertThat(profile.level()).isEqualTo(PadesLevel.B_B);
        assertThat(profile.timestamped()).isFalse();
        assertThat(profile.automatic()).isFalse();
    }

    @Test
    @DisplayName("a blank default signs at B-B rather than going online")
    void blankDefaultIsBaseline() {
        assertThat(SignatureLevelPolicy.profile(null, null, 0, settings("", "B-B")).level())
                .isEqualTo(PadesLevel.B_B);
        assertThat(SignatureLevelPolicy.profile(null, null, 0, settings(null, "B-B")).level())
                .isEqualTo(PadesLevel.B_B);
    }

    @Test
    @DisplayName("raising only the minimum raises the default instead of refusing every request")
    void minimumRaisesDefault() {
        SignatureProfile profile =
                SignatureLevelPolicy.profile(null, null, 0, settings("B-B", "B-LT"));

        assertThat(profile.level()).isEqualTo(PadesLevel.B_LT);
        assertThat(profile.floor()).isEqualTo(PadesLevel.B_LT);
    }

    @Test
    @DisplayName("a blank request takes the administrator's default level")
    void blankTakesConfiguredDefault() {
        SignatureProfile profile =
                SignatureLevelPolicy.profile(" ", null, 0, settings("B-B", "B-B"));

        assertThat(profile.automatic()).isFalse();
        assertThat(profile.level()).isEqualTo(PadesLevel.B_B);
    }

    @Test
    @DisplayName("an explicit level is strict")
    void explicitLevelIsStrict() {
        SignatureProfile profile =
                SignatureLevelPolicy.profile("b-lta", null, 2, settings("AUTO", "B-B"));

        assertThat(profile.automatic()).isFalse();
        assertThat(profile.level()).isEqualTo(PadesLevel.B_LTA);
        assertThat(profile.certificationLevel()).isEqualTo(2);
    }

    @Test
    @DisplayName("automatic falls back no lower than the minimum")
    void automaticFloorIsMinimum() {
        SignatureProfile profile =
                SignatureLevelPolicy.profile("AUTO", null, 0, settings("AUTO", "B-T"));

        assertThat(profile.level()).isEqualTo(PadesLevel.B_LT);
        assertThat(profile.floor()).isEqualTo(PadesLevel.B_T);
    }

    @Test
    @DisplayName("a minimum above the automatic target makes automatic strict at the minimum")
    void minimumAboveAutomaticTarget() {
        SignatureProfile profile =
                SignatureLevelPolicy.profile(null, null, 0, settings("AUTO", "B-LTA"));

        assertThat(profile.automatic()).isFalse();
        assertThat(profile.level()).isEqualTo(PadesLevel.B_LTA);
    }

    @Test
    @DisplayName("an explicit level below the minimum is refused")
    void refusesLevelBelowMinimum() {
        assertThatThrownBy(
                        () ->
                                SignatureLevelPolicy.profile(
                                        "B-T", null, 0, settings("AUTO", "B-LT")))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("at least B-LT");
    }

    @Test
    @DisplayName("an unknown level is refused")
    void refusesUnknownLevel() {
        assertThatThrownBy(
                        () -> SignatureLevelPolicy.profile("B-X", null, 0, settings("AUTO", "B-B")))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
