package stirling.software.SPDF.controller.api.security;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Calendar;
import java.util.Date;

import org.apache.pdfbox.pdmodel.interactive.digitalsignature.PDSignature;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import stirling.software.SPDF.service.CertificateValidationService.ValidationTime;

class ValidateSignatureClaimedTimeTest {

    private static PDSignature signature(boolean pades, Calendar date) {
        PDSignature signature = new PDSignature();
        signature.setSubFilter(
                pades
                        ? PDSignature.SUBFILTER_ETSI_CADES_DETACHED
                        : PDSignature.SUBFILTER_ADBE_PKCS7_DETACHED);
        if (date != null) {
            signature.setSignDate(date);
        }
        return signature;
    }

    @Test
    @DisplayName("a PAdES signature without a CMS signing time is checked at its /M date")
    void padesUsesSignatureDictionaryDate() {
        Calendar signed = Calendar.getInstance();
        signed.set(2020, Calendar.MARCH, 1, 12, 0, 0);
        signed.set(Calendar.MILLISECOND, 0);

        ValidationTime time =
                ValidateSignatureController.claimedTime(null, signature(true, signed));

        assertThat(time.date).isEqualTo(signed.getTime());
        assertThat(time.source).isEqualTo("signing-time");
    }

    @Test
    @DisplayName("a time from the CMS wins, and other signature types are left as they were")
    void leavesOtherSignaturesAlone() {
        ValidationTime fromCms = new ValidationTime(new Date(0), "timestamp");

        assertThat(
                        ValidateSignatureController.claimedTime(
                                fromCms, signature(true, Calendar.getInstance())))
                .isSameAs(fromCms);
        assertThat(
                        ValidateSignatureController.claimedTime(
                                null, signature(false, Calendar.getInstance())))
                .isNull();
        assertThat(ValidateSignatureController.claimedTime(null, signature(true, null))).isNull();
    }
}
