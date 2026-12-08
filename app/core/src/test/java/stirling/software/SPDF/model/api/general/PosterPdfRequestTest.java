package stirling.software.SPDF.model.api.general;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Set;
import java.util.stream.Collectors;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import jakarta.validation.Validation;
import jakarta.validation.Validator;

import stirling.software.common.web.InMemoryMultipartFile;
import stirling.software.common.web.MultipartFile;

@DisplayName("PosterPdfRequest")
class PosterPdfRequestTest {

    private static MultipartFile file() {
        return new InMemoryMultipartFile(
                "fileInput", "in.pdf", "application/pdf", new byte[] {1, 2, 3});
    }

    @Nested
    @DisplayName("defaults")
    class Defaults {

        @Test
        @DisplayName("pageSize=A4, xFactor=2, yFactor=2, rightToLeft=false")
        void defaultValues() {
            PosterPdfRequest req = new PosterPdfRequest();

            assertThat(req.getPageSize()).isEqualTo("A4");
            assertThat(req.getXFactor()).isEqualTo(2);
            assertThat(req.getYFactor()).isEqualTo(2);
            assertThat(req.isRightToLeft()).isFalse();
            assertThat(req.getFileInput()).isNull();
        }
    }

    @Nested
    @DisplayName("accessors")
    class Accessors {

        @Test
        @DisplayName("setters round-trip every field including inherited")
        void setters() {
            PosterPdfRequest req = new PosterPdfRequest();
            MultipartFile f = file();
            req.setFileInput(f);
            req.setPageSize("A3");
            req.setXFactor(5);
            req.setYFactor(7);
            req.setRightToLeft(true);

            assertThat(req.getFileInput()).isSameAs(f);
            assertThat(req.getPageSize()).isEqualTo("A3");
            assertThat(req.getXFactor()).isEqualTo(5);
            assertThat(req.getYFactor()).isEqualTo(7);
            assertThat(req.isRightToLeft()).isTrue();
        }
    }

    @Nested
    @DisplayName("validation")
    class Constraints {

        private final Validator validator =
                Validation.buildDefaultValidatorFactory().getValidator();

        private Set<String> violatedFields(PosterPdfRequest req) {
            return validator.validate(req).stream()
                    .map(v -> v.getPropertyPath().toString())
                    .collect(Collectors.toSet());
        }

        @ParameterizedTest
        @ValueSource(ints = {1, 10})
        @DisplayName("factors inside 1..10 are accepted")
        void inRange(int factor) {
            PosterPdfRequest req = new PosterPdfRequest();
            req.setXFactor(factor);
            req.setYFactor(factor);

            assertThat(violatedFields(req)).doesNotContain("xFactor", "yFactor");
        }

        @ParameterizedTest
        @ValueSource(ints = {-1, 0, 11, 4000})
        @DisplayName("factors outside 1..10 are rejected")
        void outOfRange(int factor) {
            PosterPdfRequest req = new PosterPdfRequest();
            req.setXFactor(factor);
            req.setYFactor(factor);

            assertThat(violatedFields(req)).contains("xFactor", "yFactor");
        }
    }

    @Nested
    @DisplayName("equals/hashCode/toString")
    class Equality {

        @Test
        @DisplayName("two fresh default instances are equal and share a hashCode")
        void equalInstances() {
            PosterPdfRequest a = new PosterPdfRequest();
            PosterPdfRequest b = new PosterPdfRequest();

            assertThat(a).isEqualTo(b).hasSameHashCodeAs(b);
        }

        @Test
        @DisplayName("differing subclass field breaks equality")
        void notEqual() {
            PosterPdfRequest a = new PosterPdfRequest();
            PosterPdfRequest b = new PosterPdfRequest();
            b.setXFactor(9);

            assertThat(a).isNotEqualTo(b).isNotEqualTo(null).isNotEqualTo("string");
        }

        @Test
        @DisplayName("toString contains a representative field value")
        void toStringContent() {
            PosterPdfRequest req = new PosterPdfRequest();

            assertThat(req.toString()).isNotNull().contains("pageSize=A4");
        }
    }
}
