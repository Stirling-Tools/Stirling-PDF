package stirling.software.common.util;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.junit.jupiter.api.Assertions.fail;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.common.PDMetadata;
import org.apache.xmpbox.XMPMetadata;
import org.apache.xmpbox.xml.XmpParsingException;
import org.apache.xmpbox.xml.XmpSerializer;
import org.junit.jupiter.api.Test;

class XmpUtilsTest {

    @Test
    void parsesAPacketUnderTheLimit() throws Exception {
        XMPMetadata source = XMPMetadata.createXMPMetadata();
        source.createAndAddDublinCoreSchema().setTitle("Report");
        ByteArrayOutputStream packet = new ByteArrayOutputStream();
        new XmpSerializer().serialize(source, packet, true);

        try (PDDocument document = new PDDocument()) {
            PDMetadata metadata = new PDMetadata(document);
            metadata.importXMPMetadata(packet.toByteArray());

            XMPMetadata parsed = XmpUtils.parse(metadata, false);

            assertThat(parsed.getDublinCoreSchema().getTitle()).isEqualTo("Report");
        }
    }

    private static final List<String> MALFORMED_FIXTURES =
            List.of(
                    "description-null.xmp",
                    "array-property-null.xmp",
                    "property-description-null.xmp",
                    "array-property-class-cast.xmp",
                    "packet-end-length4.xmp",
                    "packet-end-length5.xmp");

    @Test
    void rejectsMalformedPacketsThroughCheckedContract() throws Exception {
        for (String fixture : MALFORMED_FIXTURES) {
            try (PDDocument document = new PDDocument()) {
                PDMetadata metadata = new PDMetadata(document);
                metadata.importXMPMetadata(readFixture(fixture));
                assertRejected(metadata, true, fixture);
                assertRejected(metadata, false, fixture);
            }
        }
    }

    @Test
    void wrapsParserRuntimeExceptionsAsFormatErrorsPreservingCause() throws Exception {
        Map<String, Class<? extends RuntimeException>> lenientCauses =
                Map.of(
                        "description-null.xmp", NullPointerException.class,
                        "array-property-null.xmp", NullPointerException.class,
                        "property-description-null.xmp", NullPointerException.class,
                        "array-property-class-cast.xmp", ClassCastException.class,
                        "packet-end-length4.xmp", StringIndexOutOfBoundsException.class,
                        "packet-end-length5.xmp", StringIndexOutOfBoundsException.class);

        for (Map.Entry<String, Class<? extends RuntimeException>> entry :
                lenientCauses.entrySet()) {
            assertWrappedFormatFailure(entry.getKey(), false, entry.getValue());
        }
        assertWrappedFormatFailure(
                "packet-end-length4.xmp", true, StringIndexOutOfBoundsException.class);
    }

    private static void assertRejected(PDMetadata metadata, boolean strict, String name) {
        try {
            XmpUtils.parse(metadata, strict);
            fail("Expected malformed XMP to be rejected for " + name + " (strict=" + strict + ")");
        } catch (IOException | XmpParsingException expected) {
            // malformed packet is rejected through the declared checked contract
        }
    }

    private static void assertWrappedFormatFailure(
            String fixture, boolean strict, Class<? extends RuntimeException> causeType)
            throws IOException {
        try (PDDocument document = new PDDocument()) {
            PDMetadata metadata = new PDMetadata(document);
            metadata.importXMPMetadata(readFixture(fixture));
            try {
                XmpUtils.parse(metadata, strict);
                fail("Expected XmpParsingException for " + fixture + " (strict=" + strict + ")");
            } catch (XmpParsingException e) {
                assertThat(e.getErrorType())
                        .as(fixture + " strict=" + strict)
                        .isEqualTo(XmpParsingException.ErrorType.Format);
                assertThat(e.getCause())
                        .as(fixture + " strict=" + strict)
                        .isExactlyInstanceOf(causeType);
            }
        }
    }

    private static byte[] readFixture(String name) {
        try (InputStream in =
                XmpUtilsTest.class.getResourceAsStream(
                        "/stirling/software/common/util/XmpUtilsRegression/" + name)) {
            assertThat(in).as(name).isNotNull();
            return in.readAllBytes();
        } catch (IOException e) {
            throw new RuntimeException(e);
        }
    }

    @Test
    void refusesAPacketOverTheLimit() throws Exception {
        byte[] oversized =
                ("<!--" + "x".repeat(XmpUtils.MAX_XMP_BYTES) + "-->")
                        .getBytes(StandardCharsets.US_ASCII);

        try (PDDocument document = new PDDocument()) {
            PDMetadata metadata = new PDMetadata(document);
            metadata.importXMPMetadata(oversized);

            assertThatThrownBy(() -> XmpUtils.parse(metadata, false))
                    .isInstanceOf(IOException.class)
                    .hasMessageContaining(String.valueOf(XmpUtils.MAX_XMP_BYTES));
        }
    }
}
