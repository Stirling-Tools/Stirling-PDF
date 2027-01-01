package stirling.software.common.util;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.junit.jupiter.api.Assertions.fail;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mockConstruction;
import static org.mockito.Mockito.when;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.List;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.common.PDMetadata;
import org.apache.xmpbox.XMPMetadata;
import org.apache.xmpbox.xml.DomXmpParser;
import org.apache.xmpbox.xml.XmpParsingException;
import org.apache.xmpbox.xml.XmpSerializer;
import org.junit.jupiter.api.Test;
import org.mockito.MockedConstruction;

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
    void wrapsControlledParserRuntimeExceptionsAsFormatErrorsPreservingCause() throws Exception {
        RuntimeException failure = new IllegalStateException("controlled parser failure");
        try (MockedConstruction<DomXmpParser> ignored =
                        mockConstruction(
                                DomXmpParser.class,
                                (parser, context) ->
                                        when(parser.parse(any(InputStream.class)))
                                                .thenThrow(failure));
                PDDocument document = new PDDocument()) {
            PDMetadata metadata = new PDMetadata(document);
            metadata.importXMPMetadata(
                    "<x:xmpmeta xmlns:x=\"adobe:ns:meta/\"/>".getBytes(StandardCharsets.US_ASCII));
            assertThatThrownBy(() -> XmpUtils.parse(metadata, false))
                    .isInstanceOfSatisfying(
                            XmpParsingException.class,
                            e -> {
                                assertThat(e.getErrorType())
                                        .isEqualTo(XmpParsingException.ErrorType.Format);
                                assertThat(e.getCause()).isSameAs(failure);
                            });
        }
    }

    private static void assertRejected(PDMetadata metadata, boolean strict, String name) {
        try {
            XmpUtils.parse(metadata, strict);
            fail("Expected malformed XMP to be rejected for " + name + " (strict=" + strict + ")");
        } catch (IOException | XmpParsingException expected) {
            // malformed packet is rejected through the declared checked contract
        }
    }

    private static byte[] readFixture(String name) {
        try (InputStream in =
                XmpUtilsTest.class.getResourceAsStream(
                        "/stirling/software/common/util/XmpUtilsRegression/" + name)) {
            assertThat(in).as(name).isNotNull();
            return in.readAllBytes();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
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
