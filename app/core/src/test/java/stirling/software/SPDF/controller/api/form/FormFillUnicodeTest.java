package stirling.software.SPDF.controller.api.form;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.Map;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.cos.COSDictionary;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDResources;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.font.PDFont;
import org.apache.pdfbox.pdmodel.font.PDType0Font;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.apache.pdfbox.pdmodel.interactive.annotation.PDAnnotationWidget;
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

    private static byte[] fill(Map<String, String> values) throws IOException {
        try (PDDocument document = helveticaForm()) {
            FormUtils.applyFieldValues(document, values, false, true);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            document.save(out);
            return out.toByteArray();
        }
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
