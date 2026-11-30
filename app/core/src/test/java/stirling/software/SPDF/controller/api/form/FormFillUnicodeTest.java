package stirling.software.SPDF.controller.api.form;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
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
    void fieldsCreatedTogetherShareOneEmbeddedFont() throws IOException {
        byte[] created;
        try (PDDocument document = helveticaForm()) {
            FormUtils.addFields(
                    document,
                    List.of(
                            textDefinition("first", 560, "Иван"),
                            textDefinition("second", 520, "Москва")));
            created = save(document);
        }

        try (PDDocument reopened = Loader.loadPDF(created)) {
            PDAcroForm acroForm = reopened.getDocumentCatalog().getAcroForm();
            PDTextField first = (PDTextField) acroForm.getField("first");
            PDTextField second = (PDTextField) acroForm.getField("second");
            assertThat(first.getValueAsString()).isEqualTo("Иван");
            assertThat(second.getValueAsString()).isEqualTo("Москва");
            String font = fontName(first.getCOSObject());
            assertThat(font).isNotEqualTo("Helv").isEqualTo(fontName(second.getCOSObject()));
            long notoFonts = 0;
            for (COSName name : acroForm.getDefaultResources().getFontNames()) {
                if (acroForm.getDefaultResources().getFont(name) instanceof PDType0Font) {
                    notoFonts++;
                }
            }
            assertThat(notoFonts).isEqualTo(1);
        }
    }

    @Test
    void widgetAppearanceWithoutAFontKeepsItsColour() throws IOException {
        byte[] filled;
        try (PDDocument document = helveticaForm()) {
            PDAcroForm acroForm = document.getDocumentCatalog().getAcroForm();
            PDPage page = document.getPage(0);
            PDTextField field = new PDTextField(acroForm);
            field.setPartialName("tinted");
            field.setDefaultAppearance("/Helv 14 Tf 0 g");
            PDAnnotationWidget widget = new PDAnnotationWidget();
            widget.setRectangle(new PDRectangle(72, 560, 328, 24));
            widget.setPage(page);
            widget.getCOSObject().setString(COSName.DA, "1 0 0 rg");
            field.setWidgets(List.of(widget));
            page.getAnnotations().add(widget);
            acroForm.getFields().add(field);

            FormUtils.applyFieldValues(document, Map.of("tinted", "Иван"), false, true);
            filled = save(document);
        }

        try (PDDocument reopened = Loader.loadPDF(filled)) {
            PDTextField tinted =
                    (PDTextField) reopened.getDocumentCatalog().getAcroForm().getField("tinted");
            String font = fontName(tinted.getCOSObject());
            assertThat(tinted.getValueAsString()).isEqualTo("Иван");
            assertThat(tinted.getWidgets().getFirst().getCOSObject().getString(COSName.DA))
                    .isEqualTo("/" + font + " 14 Tf 1 0 0 rg");
        }
    }

    @Test
    void editingADefaultValueInPlaceKeepsEveryWidget() throws IOException {
        byte[] edited;
        try (PDDocument document = helveticaForm()) {
            PDAcroForm acroForm = document.getDocumentCatalog().getAcroForm();
            PDPage second = new PDPage(PDRectangle.LETTER);
            document.addPage(second);
            PDTextField field = new PDTextField(acroForm);
            field.setPartialName("signer");
            field.setDefaultAppearance("/Helv 12 Tf 0 g");
            PDAnnotationWidget onFirst = new PDAnnotationWidget();
            onFirst.setRectangle(new PDRectangle(72, 560, 328, 24));
            onFirst.setPage(document.getPage(0));
            PDAnnotationWidget onSecond = new PDAnnotationWidget();
            onSecond.setRectangle(new PDRectangle(72, 300, 328, 24));
            onSecond.setPage(second);
            field.setWidgets(List.of(onFirst, onSecond));
            document.getPage(0).getAnnotations().add(onFirst);
            second.getAnnotations().add(onSecond);
            acroForm.getFields().add(field);

            FormUtils.modifyFormFields(
                    document, List.of(modification("signer", "text", "Иван")), new ArrayList<>());
            edited = save(document);
        }

        try (PDDocument reopened = Loader.loadPDF(edited)) {
            PDTextField signer =
                    (PDTextField) reopened.getDocumentCatalog().getAcroForm().getField("signer");
            assertThat(signer.getValueAsString()).isEqualTo("Иван");
            assertThat(signer.getWidgets()).hasSize(2);
            assertThat(reopened.getPage(1).getAnnotations()).hasSize(1);
        }
    }

    @Test
    void changingATypeUnderTheSameNameKeepsTheReplacementListed() throws IOException {
        byte[] edited;
        try (PDDocument document = helveticaForm()) {
            FormUtils.addFields(
                    document,
                    List.of(
                            new FormUtils.NewFormFieldDefinition(
                                    "agree",
                                    "agree",
                                    "checkbox",
                                    0,
                                    72f,
                                    560f,
                                    20f,
                                    20f,
                                    false,
                                    false,
                                    null,
                                    null,
                                    null,
                                    null,
                                    false,
                                    false,
                                    null,
                                    null,
                                    null,
                                    null)));
            FormUtils.modifyFormFields(
                    document, List.of(modification("agree", "text", "Иван")), new ArrayList<>());
            edited = save(document);
        }

        try (PDDocument reopened = Loader.loadPDF(edited)) {
            PDAcroForm acroForm = reopened.getDocumentCatalog().getAcroForm();
            assertThat(acroForm.getField("agree")).isInstanceOf(PDTextField.class);
            assertThat(acroForm.getField("agree").getValueAsString()).isEqualTo("Иван");
        }
    }

    private static FormUtils.ModifyFormFieldDefinition modification(
            String target, String type, String defaultValue) {
        return new FormUtils.ModifyFormFieldDefinition(
                target,
                target,
                null,
                type,
                null,
                null,
                null,
                null,
                null,
                null,
                null,
                null,
                defaultValue,
                null,
                null,
                null,
                null,
                null,
                null,
                null,
                null);
    }

    private static FormUtils.NewFormFieldDefinition textDefinition(
            String name, float y, String defaultValue) {
        return new FormUtils.NewFormFieldDefinition(
                name,
                name,
                "text",
                0,
                72f,
                y,
                328f,
                24f,
                false,
                false,
                null,
                defaultValue,
                null,
                null,
                false,
                false,
                null,
                null,
                null,
                null);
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
