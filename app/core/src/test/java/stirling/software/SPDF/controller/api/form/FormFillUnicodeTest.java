package stirling.software.SPDF.controller.api.form;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.contentstream.operator.Operator;
import org.apache.pdfbox.contentstream.operator.OperatorName;
import org.apache.pdfbox.cos.COSArray;
import org.apache.pdfbox.cos.COSBase;
import org.apache.pdfbox.cos.COSDictionary;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.cos.COSString;
import org.apache.pdfbox.pdfparser.PDFStreamParser;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDResources;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.font.PDFont;
import org.apache.pdfbox.pdmodel.font.PDType0Font;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.apache.pdfbox.pdmodel.graphics.PDXObject;
import org.apache.pdfbox.pdmodel.graphics.form.PDFormXObject;
import org.apache.pdfbox.pdmodel.interactive.annotation.PDAnnotationWidget;
import org.apache.pdfbox.pdmodel.interactive.annotation.PDAppearanceStream;
import org.apache.pdfbox.pdmodel.interactive.form.PDAcroForm;
import org.apache.pdfbox.pdmodel.interactive.form.PDTextField;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import stirling.software.common.util.FormUtils;

class FormFillUnicodeTest {

    @ParameterizedTest
    @ValueSource(
            strings = {
                "นนท์",
                "Иван",
                "中文",
                "こんにちは",
                "서울",
                "שלום",
                "مرحبا",
                "नमस्ते",
                "Ivan Иван 中文"
            })
    void fillsHelveticaFieldWithNonLatinText(String value) throws IOException {
        byte[] filled = fill(Map.of("name", value, "city", "London"));

        try (PDDocument reopened = Loader.loadPDF(filled)) {
            PDAcroForm acroForm = reopened.getDocumentCatalog().getAcroForm();
            PDTextField name = (PDTextField) acroForm.getField("name");
            assertThat(name.getValueAsString()).isEqualTo(value);
            assertThat(fieldFont(acroForm, name)).isInstanceOf(PDType0Font.class);
            assertThat(fieldFont(acroForm, name).getName()).contains("Noto");
            assertThat(fieldFont(acroForm, name).isEmbedded()).isTrue();
            assertThat(name.getDefaultAppearance()).endsWith(" 12 Tf 0 g");

            PDTextField city = (PDTextField) acroForm.getField("city");
            assertThat(city.getValueAsString()).isEqualTo("London");
            assertThat(city.getDefaultAppearance()).isEqualTo("/Helv 14 Tf 0 0 1 rg");
        }
    }

    @Test
    void latinTextKeepsHelvetica() throws IOException {
        byte[] filled = fill(Map.of("name", "John Smith"));

        try (PDDocument reopened = Loader.loadPDF(filled)) {
            PDAcroForm acroForm = reopened.getDocumentCatalog().getAcroForm();
            PDTextField name = (PDTextField) acroForm.getField("name");
            assertThat(name.getValueAsString()).isEqualTo("John Smith");
            assertThat(name.getDefaultAppearance()).isEqualTo("/Helv 12 Tf 0 g");
        }
    }

    @Test
    void fillsWhenTheResourceCacheIsDisabled() throws IOException {
        byte[] filled;
        try (PDDocument document = helveticaForm()) {
            document.setResourceCache(null);
            FormUtils.applyFieldValues(document, Map.of("name", "Иван"), false, true);
            filled = save(document);
        }

        try (PDDocument reopened = Loader.loadPDF(filled)) {
            PDAcroForm acroForm = reopened.getDocumentCatalog().getAcroForm();
            PDTextField name = (PDTextField) acroForm.getField("name");
            assertThat(name.getValueAsString()).isEqualTo("Иван");
            assertThat(fieldFont(acroForm, name).isEmbedded()).isTrue();
        }
    }

    @Test
    void fieldsInOneScriptShareOneEmbeddedFont() throws IOException {
        byte[] filled = fill(Map.of("name", "Иван", "city", "Москва"));

        try (PDDocument reopened = Loader.loadPDF(filled)) {
            PDAcroForm acroForm = reopened.getDocumentCatalog().getAcroForm();
            String nameFont = fontName(acroForm.getField("name").getCOSObject());
            String cityFont = fontName(acroForm.getField("city").getCOSObject());
            assertThat(nameFont).isEqualTo(cityFont).isNotEqualTo("Helv");
            assertThat(((PDTextField) acroForm.getField("city")).getDefaultAppearance())
                    .isEqualTo("/" + cityFont + " 14 Tf 0 0 1 rg");
        }
    }

    @Test
    void everyFontSelectionInTheAppearanceIsReplaced() throws IOException {
        byte[] filled;
        try (PDDocument document = helveticaForm()) {
            document.getDocumentCatalog()
                    .getAcroForm()
                    .getField("name")
                    .getCOSObject()
                    .setString(COSName.DA, "/Helv 12 Tf /Helv 14 Tf 0 g");
            FormUtils.applyFieldValues(document, Map.of("name", "Иван"), false, true);
            filled = save(document);
        }

        try (PDDocument reopened = Loader.loadPDF(filled)) {
            PDTextField name =
                    (PDTextField) reopened.getDocumentCatalog().getAcroForm().getField("name");
            String font = fontName(name.getCOSObject());
            assertThat(name.getValueAsString()).isEqualTo("Иван");
            assertThat(name.getDefaultAppearance())
                    .isEqualTo("/" + font + " 12 Tf /" + font + " 14 Tf 0 g");
        }
    }

    @Test
    void aCommentInsideTheAppearanceDoesNotHideTheFont() throws IOException {
        byte[] filled;
        try (PDDocument document = helveticaForm()) {
            document.getDocumentCatalog()
                    .getAcroForm()
                    .getField("name")
                    .getCOSObject()
                    .setString(COSName.DA, "/Helv % selected face\n14 Tf 1 0 0 rg");
            FormUtils.applyFieldValues(document, Map.of("name", "Иван"), false, true);
            filled = save(document);
        }

        try (PDDocument reopened = Loader.loadPDF(filled)) {
            PDTextField name =
                    (PDTextField) reopened.getDocumentCatalog().getAcroForm().getField("name");
            String font = fontName(name.getCOSObject());
            assertThat(name.getValueAsString()).isEqualTo("Иван");
            assertThat(name.getDefaultAppearance()).isEqualTo("/" + font + " 14 Tf 1 0 0 rg");
        }
    }

    @Test
    void kidWidgetsKeepTheirOwnSizeAndColour() throws IOException {
        byte[] filled;
        try (PDDocument document = helveticaForm()) {
            PDAcroForm acroForm = document.getDocumentCatalog().getAcroForm();
            PDPage page = document.getPage(0);
            PDTextField field = new PDTextField(acroForm);
            field.setPartialName("kid");
            field.setDefaultAppearance("/Helv 12 Tf 0 g");
            PDAnnotationWidget widget = new PDAnnotationWidget();
            widget.setRectangle(new PDRectangle(72, 560, 328, 24));
            widget.setPage(page);
            widget.getCOSObject().setString(COSName.DA, "/Helv 18 Tf 1 0 0 rg");
            field.setWidgets(List.of(widget));
            page.getAnnotations().add(widget);
            acroForm.getFields().add(field);

            FormUtils.applyFieldValues(document, Map.of("kid", "Иван"), false, true);
            filled = save(document);
        }

        try (PDDocument reopened = Loader.loadPDF(filled)) {
            PDTextField kid =
                    (PDTextField) reopened.getDocumentCatalog().getAcroForm().getField("kid");
            String font = fontName(kid.getCOSObject());
            assertThat(font).isNotEqualTo("Helv");
            assertThat(kid.getValueAsString()).isEqualTo("Иван");
            assertThat(kid.getDefaultAppearance()).isEqualTo("/" + font + " 12 Tf 0 g");
            assertThat(kid.getWidgets().getFirst().getCOSObject().getString(COSName.DA))
                    .isEqualTo("/" + font + " 18 Tf 1 0 0 rg");
        }
    }

    @Test
    void rtlTextDrawsInVisualOrderWhileKeepingLogicalValue() throws IOException {
        Map<String, String> expectedVisual =
                Map.of(
                        "محمد", "دمحم",
                        "مرحبا", "ابحرم",
                        "שלום", "םולש",
                        "محمد 123", "123 دمحم");
        for (Map.Entry<String, String> entry : expectedVisual.entrySet()) {
            String logical = entry.getKey();
            String visual = entry.getValue();
            byte[] filled = fill(Map.of("name", logical));

            try (PDDocument reopened = Loader.loadPDF(filled)) {
                PDAcroForm acroForm = reopened.getDocumentCatalog().getAcroForm();
                PDTextField name = (PDTextField) acroForm.getField("name");
                assertThat(name.getValueAsString()).isEqualTo(logical);
                assertThat(drawnAppearanceLines(acroForm, name)).containsExactly(visual);
            }
        }
    }

    @Test
    void multilineRtlTextDrawsEachLineInVisualOrder() throws IOException {
        byte[] filled;
        try (PDDocument document = helveticaForm()) {
            PDTextField name =
                    (PDTextField) document.getDocumentCatalog().getAcroForm().getField("name");
            name.setMultiline(true);
            name.getWidgets().getFirst().setRectangle(new PDRectangle(72, 640, 328, 60));
            FormUtils.applyFieldValues(document, Map.of("name", "محمد\nعلي"), false, true);
            filled = save(document);
        }

        try (PDDocument reopened = Loader.loadPDF(filled)) {
            PDAcroForm acroForm = reopened.getDocumentCatalog().getAcroForm();
            PDTextField name = (PDTextField) acroForm.getField("name");
            assertThat(name.getValueAsString()).isEqualTo("محمد\nعلي");
            assertThat(drawnAppearanceLines(acroForm, name)).containsExactly("دمحم", "يلع");
        }
    }

    @Test
    void flattenedRtlFieldDrawsInVisualOrder() throws IOException {
        byte[] flattened;
        try (PDDocument document = helveticaForm()) {
            FormUtils.applyFieldValues(document, Map.of("name", "محمد"), true, true);
            flattened = save(document);
        }

        try (PDDocument reopened = Loader.loadPDF(flattened)) {
            PDPage page = reopened.getPage(0);
            List<String> drawn =
                    decodeDrawnLines(new PDFStreamParser(page).parse(), page.getResources(), null);
            assertThat(drawn).contains("دمحم");
        }
    }

    @Test
    void failedBidiFillInNonStrictModeDoesNotRevertToPreviousValue() throws IOException {
        try (PDDocument document = helveticaForm()) {
            FormUtils.applyFieldValues(document, Map.of("name", "old"), false, true);
            assertThatThrownBy(
                            () ->
                                    FormUtils.applyFieldValues(
                                            document, Map.of("name", "שלום 中文"), false, false))
                    .isInstanceOf(IllegalArgumentException.class);
            PDTextField name =
                    (PDTextField) document.getDocumentCatalog().getAcroForm().getField("name");
            assertThat(name.getValueAsString()).isEqualTo("שלום 中文");
        }
    }

    private static List<String> drawnAppearanceLines(PDAcroForm acroForm, PDTextField field)
            throws IOException {
        PDAnnotationWidget widget = field.getWidgets().getFirst();
        PDAppearanceStream appearance =
                widget.getAppearance().getNormalAppearance().getAppearanceStream();
        List<Object> tokens = new PDFStreamParser(appearance).parse();
        return decodeDrawnLines(tokens, appearance.getResources(), acroForm.getDefaultResources());
    }

    private static List<String> decodeDrawnLines(
            List<Object> tokens, PDResources primaryResources, PDResources fallbackResources)
            throws IOException {
        List<String> lines = new ArrayList<>();
        PDFont currentFont = null;
        for (int i = 0; i < tokens.size(); i++) {
            Object token = tokens.get(i);
            if (!(token instanceof Operator op)) {
                continue;
            }
            String opName = op.getName();
            if (OperatorName.SET_FONT_AND_SIZE.equals(opName)
                    && i >= 2
                    && tokens.get(i - 2) instanceof COSName fontName) {
                currentFont = primaryResources != null ? primaryResources.getFont(fontName) : null;
                if (currentFont == null && fallbackResources != null) {
                    currentFont = fallbackResources.getFont(fontName);
                }
            } else if (OperatorName.SHOW_TEXT.equals(opName)
                    && i >= 1
                    && tokens.get(i - 1) instanceof COSString cosString
                    && currentFont != null) {
                lines.add(decodeCosString(currentFont, cosString));
            } else if (OperatorName.SHOW_TEXT_ADJUSTED.equals(opName)
                    && i >= 1
                    && tokens.get(i - 1) instanceof COSArray array
                    && currentFont != null) {
                StringBuilder sb = new StringBuilder();
                for (COSBase item : array) {
                    if (item instanceof COSString cosString) {
                        sb.append(decodeCosString(currentFont, cosString));
                    }
                }
                lines.add(sb.toString());
            } else if (OperatorName.DRAW_OBJECT.equals(opName)
                    && i >= 1
                    && tokens.get(i - 1) instanceof COSName xobjName) {
                PDXObject xobj =
                        primaryResources != null ? primaryResources.getXObject(xobjName) : null;
                if (xobj == null && fallbackResources != null) {
                    xobj = fallbackResources.getXObject(xobjName);
                }
                if (xobj instanceof PDFormXObject formXObject) {
                    lines.addAll(
                            decodeDrawnLines(
                                    new PDFStreamParser(formXObject).parse(),
                                    formXObject.getResources(),
                                    primaryResources != null
                                            ? primaryResources
                                            : fallbackResources));
                }
            }
        }
        return lines;
    }

    private static String decodeCosString(PDFont font, COSString cosString) throws IOException {
        StringBuilder out = new StringBuilder();
        try (InputStream in = new ByteArrayInputStream(cosString.getBytes())) {
            while (in.available() > 0) {
                int code = font.readCode(in);
                String unicode = font.toUnicode(code);
                if (unicode != null) {
                    out.append(unicode);
                }
            }
        }
        return out.toString();
    }

    private static byte[] fill(Map<String, String> values) throws IOException {
        try (PDDocument document = helveticaForm()) {
            FormUtils.applyFieldValues(document, values, false, true);
            return save(document);
        }
    }

    private static byte[] save(PDDocument document) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        document.save(out);
        return out.toByteArray();
    }

    private static PDDocument helveticaForm() throws IOException {
        PDDocument document = new PDDocument();
        PDPage page = new PDPage(PDRectangle.LETTER);
        document.addPage(page);
        PDAcroForm acroForm = new PDAcroForm(document);
        document.getDocumentCatalog().setAcroForm(acroForm);
        PDResources dr = new PDResources();
        dr.put(COSName.getPDFName("Helv"), new PDType1Font(Standard14Fonts.FontName.HELVETICA));
        acroForm.setDefaultResources(dr);
        acroForm.setDefaultAppearance("/Helv 12 Tf 0 g");
        acroForm.getFields().add(textField(acroForm, page, "name", 680, "/Helv 12 Tf 0 g"));
        acroForm.getFields().add(textField(acroForm, page, "city", 620, "/Helv 14 Tf 0 0 1 rg"));
        return document;
    }

    private static PDTextField textField(
            PDAcroForm acroForm, PDPage page, String name, float y, String da) throws IOException {
        PDTextField field = new PDTextField(acroForm);
        field.setPartialName(name);
        field.setDefaultAppearance(da);
        PDAnnotationWidget widget = field.getWidgets().getFirst();
        widget.setRectangle(new PDRectangle(72, y, 328, 24));
        widget.setPage(page);
        page.getAnnotations().add(widget);
        return field;
    }

    private static PDFont fieldFont(PDAcroForm acroForm, PDTextField field) throws IOException {
        return acroForm.getDefaultResources()
                .getFont(COSName.getPDFName(fontName(field.getCOSObject())));
    }

    private static String fontName(COSDictionary field) {
        String da = field.getString(COSName.DA);
        return da.substring(1, da.indexOf(' '));
    }
}
