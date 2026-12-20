package stirling.software.proprietary.formdetection.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.util.List;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.apache.pdfbox.pdmodel.interactive.form.PDAcroForm;
import org.apache.pdfbox.pdmodel.interactive.form.PDTextField;
import org.junit.jupiter.api.Test;

import stirling.software.proprietary.formdetection.model.DetectedField;

class FormFieldKeyerTest {

    private static final PDType1Font HELVETICA =
            new PDType1Font(Standard14Fonts.FontName.HELVETICA);

    private static DetectedField field(
            String type, int page, double x, double y, double w, double h, double confidence) {
        return new DetectedField(type, page, new DetectedField.RectPt(x, y, w, h), confidence);
    }

    private static PDDocument onePage() {
        PDDocument document = new PDDocument();
        document.addPage(new PDPage(new PDRectangle(612, 792)));
        return document;
    }

    private static void drawText(PDPageContentStream content, String text, float x, float y)
            throws IOException {
        content.beginText();
        content.setFont(HELVETICA, 12);
        content.newLineAtOffset(x, y);
        content.showText(text);
        content.endText();
    }

    private static void drawRect(PDPageContentStream content, float x, float y, float w, float h)
            throws IOException {
        content.addRect(x, y, w, h);
        content.stroke();
    }

    @Test
    void usesTextToTheLeftAsLabelAndSemanticName() throws IOException {
        try (PDDocument document = onePage()) {
            try (PDPageContentStream content =
                    new PDPageContentStream(document, document.getPage(0))) {
                drawText(content, "Invoice Number", 100, 604);
                drawRect(content, 230, 600, 150, 20);
            }

            List<DetectedField> keyed =
                    FormFieldKeyer.key(document, List.of(field("text", 0, 230, 600, 150, 20, 0.9)));

            assertEquals("Invoice Number", keyed.getFirst().label());
            assertEquals("invoice_number", keyed.getFirst().suggestedName());
        }
    }

    @Test
    void prefersTextImmediatelyAboveTheField() throws IOException {
        try (PDDocument document = onePage()) {
            try (PDPageContentStream content =
                    new PDPageContentStream(document, document.getPage(0))) {
                drawText(content, "Customer Name", 102, 628);
                drawRect(content, 100, 600, 150, 20);
            }

            List<DetectedField> keyed =
                    FormFieldKeyer.key(document, List.of(field("text", 0, 100, 600, 150, 20, 0.9)));

            assertEquals("Customer Name", keyed.getFirst().label());
            assertEquals("customer_name", keyed.getFirst().suggestedName());
        }
    }

    @Test
    void usesTextInsideTheFieldWhenNothingOutsideMatches() throws IOException {
        try (PDDocument document = onePage()) {
            try (PDPageContentStream content =
                    new PDPageContentStream(document, document.getPage(0))) {
                drawText(content, "Enter email", 110, 606);
                drawRect(content, 100, 600, 150, 20);
            }

            List<DetectedField> keyed =
                    FormFieldKeyer.key(document, List.of(field("text", 0, 100, 600, 150, 20, 0.9)));

            assertEquals("Enter email", keyed.getFirst().label());
            assertEquals("enter_email", keyed.getFirst().suggestedName());
        }
    }

    @Test
    void fallsBackToTypePageIndexNamesWithoutText() throws IOException {
        try (PDDocument document = onePage()) {
            document.addPage(new PDPage(new PDRectangle(612, 792)));
            List<DetectedField> detections =
                    List.of(
                            field("text", 1, 100, 600, 150, 20, 0.9),
                            field("text", 0, 100, 600, 150, 20, 0.9),
                            field("text", 0, 100, 500, 150, 20, 0.8),
                            field("checkbox", 0, 100, 400, 16, 16, 0.8),
                            field("signature", 0, 100, 300, 150, 40, 0.8));

            List<DetectedField> keyed = FormFieldKeyer.key(document, detections);

            assertEquals("text_p2_1", keyed.get(0).suggestedName());
            assertNull(keyed.get(0).label());
            assertEquals("text_p1_1", keyed.get(1).suggestedName());
            assertEquals("text_p1_2", keyed.get(2).suggestedName());
            assertEquals("checkbox_p1_1", keyed.get(3).suggestedName());
            assertEquals("signature_p1_1", keyed.get(4).suggestedName());
            assertTrue(keyed.stream().allMatch(f -> f.label() == null));
        }
    }

    @Test
    void duplicateLabelsGetUniqueSuffixedNames() throws IOException {
        try (PDDocument document = onePage()) {
            try (PDPageContentStream content =
                    new PDPageContentStream(document, document.getPage(0))) {
                drawText(content, "Name", 150, 504);
                drawText(content, "Name", 370, 504);
                drawRect(content, 200, 500, 100, 20);
                drawRect(content, 420, 500, 100, 20);
            }

            List<DetectedField> keyed =
                    FormFieldKeyer.key(
                            document,
                            List.of(
                                    field("text", 0, 200, 500, 100, 20, 0.9),
                                    field("text", 0, 420, 500, 100, 20, 0.9)));

            assertEquals(
                    List.of("Name", "Name"), keyed.stream().map(DetectedField::label).toList());
            assertEquals(
                    List.of("name", "name_2"),
                    keyed.stream().map(DetectedField::suggestedName).toList());
        }
    }

    @Test
    void multiFieldRowPicksNearestDistinctLabels() throws IOException {
        try (PDDocument document = onePage()) {
            try (PDPageContentStream content =
                    new PDPageContentStream(document, document.getPage(0))) {
                drawText(content, "First Name", 100, 604);
                drawText(content, "Last Name", 350, 604);
                drawRect(content, 230, 600, 100, 20);
                drawRect(content, 470, 600, 100, 20);
            }

            List<DetectedField> keyed =
                    FormFieldKeyer.key(
                            document,
                            List.of(
                                    field("text", 0, 230, 600, 100, 20, 0.9),
                                    field("text", 0, 470, 600, 100, 20, 0.9)));

            assertEquals(
                    List.of("First Name", "Last Name"),
                    keyed.stream().map(DetectedField::label).toList());
            assertEquals(
                    List.of("first_name", "last_name"),
                    keyed.stream().map(DetectedField::suggestedName).toList());
        }
    }

    @Test
    void avoidsNamesAlreadyUsedByExistingAcroFormFields() throws IOException {
        try (PDDocument document = onePage()) {
            PDAcroForm acroForm = new PDAcroForm(document);
            document.getDocumentCatalog().setAcroForm(acroForm);
            PDTextField existing = new PDTextField(acroForm);
            existing.setPartialName("invoice_number");
            acroForm.getFields().add(existing);

            try (PDPageContentStream content =
                    new PDPageContentStream(document, document.getPage(0))) {
                drawText(content, "Invoice Number", 100, 604);
                drawRect(content, 230, 600, 150, 20);
            }

            List<DetectedField> keyed =
                    FormFieldKeyer.key(document, List.of(field("text", 0, 230, 600, 150, 20, 0.9)));

            assertEquals("invoice_number_2", keyed.getFirst().suggestedName());
            assertEquals("Invoice Number", keyed.getFirst().label());
        }
    }

    @Test
    void ignoresNumericOnlyAndVeryLongText() throws IOException {
        try (PDDocument document = onePage()) {
            try (PDPageContentStream content =
                    new PDPageContentStream(document, document.getPage(0))) {
                drawText(content, "12345", 50, 604);
                drawText(
                        content,
                        "This is an extremely long paragraph line that is clearly not a form field"
                                + " label and must be ignored by the keyer",
                        100,
                        630);
                drawRect(content, 100, 600, 150, 20);
            }

            List<DetectedField> keyed =
                    FormFieldKeyer.key(document, List.of(field("text", 0, 100, 600, 150, 20, 0.9)));

            assertNull(keyed.getFirst().label());
            assertEquals("text_p1_1", keyed.getFirst().suggestedName());
        }
    }

    @Test
    void sanitizesLeadingDigitsAndPunctuationInNames() throws IOException {
        try (PDDocument document = onePage()) {
            try (PDPageContentStream content =
                    new PDPageContentStream(document, document.getPage(0))) {
                drawText(content, "2024 Invoice #7", 100, 604);
                drawRect(content, 230, 600, 150, 20);
            }

            List<DetectedField> keyed =
                    FormFieldKeyer.key(document, List.of(field("text", 0, 230, 600, 150, 20, 0.9)));

            assertEquals("2024 Invoice #7", keyed.getFirst().label());
            String name = keyed.getFirst().suggestedName();
            assertNotNull(name);
            assertTrue(name.matches("[a-zA-Z][a-zA-Z0-9_]*"), name);
            assertEquals("field_2024_invoice_7", name);
        }
    }
}
