package stirling.software.common.web;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.lang.reflect.Method;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.jboss.resteasy.reactive.RestForm;
import org.jboss.resteasy.reactive.common.util.CaseInsensitiveMap;
import org.jboss.resteasy.reactive.multipart.FileUpload;
import org.jboss.resteasy.reactive.server.core.multipart.FormData;
import org.jboss.resteasy.reactive.server.multipart.FormValue;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import jakarta.ws.rs.BeanParam;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.FormParam;

import stirling.software.common.web.error.MethodArgumentNotValidException;

class FormCollectionBindingFilterTest {

    static class BaseFiles {
        @RestForm List<FileUpload> fileInput;
    }

    static class Request extends BaseFiles {
        @RestForm int[] counts;
        @RestForm List<Integer> wipePages;
        @RestForm List<String> languages;
        @RestForm String overlayMode;

        @RestForm("renamed")
        List<Long> other;

        @BeanParam Nested nested;
    }

    static class Nested {
        @FormParam("tags")
        String[] tags;
    }

    static class Resource {
        @Consumes("multipart/form-data")
        public void handle(@BeanParam Request request, @RestForm String fileOrder) {}

        @Consumes({"multipart/form-data", "application/x-www-form-urlencoded"})
        public void forms(Request request) {}

        @Consumes("application/json")
        public void json(String body) {}

        public void none() {}
    }

    private static Method method(String name) {
        for (Method m : Resource.class.getDeclaredMethods()) {
            if (m.getName().equals(name)) {
                return m;
            }
        }
        throw new IllegalArgumentException(name);
    }

    private static List<String> texts(FormData form, String name) {
        return form.get(name).stream().map(FormValue::getValue).toList();
    }

    @Test
    void scanFindsCollectionFieldsAcrossBeanParamsAndSuperclasses() {
        FormCollectionFields fields = FormCollectionFields.scan(method("handle"));
        assertEquals(
                Set.of("fileInput", "counts", "wipePages", "languages", "renamed", "tags"),
                fields.collections());
        assertEquals(
                Set.of("counts", "wipePages", "languages", "renamed", "tags"), fields.splittable());
    }

    @Test
    void unannotatedDtoParameterIsScannedToo() {
        assertTrue(FormCollectionFields.scan(method("forms")).collections().contains("counts"));
    }

    @Test
    void commaSeparatedSingleValueIsSplitAndTrimmed() {
        FormData form = new FormData(100);
        form.add("counts", "1,1");
        form.add("wipePages", " 1, 2 ,");
        form.add("languages", "eng,deu");
        form.add("overlayMode", "a,b");
        FormCollectionBindingFilter.apply(form, FormCollectionFields.scan(method("handle")));

        assertEquals(List.of("1", "1"), texts(form, "counts"));
        assertEquals(List.of("1", "2"), texts(form, "wipePages"));
        assertEquals(List.of("eng", "deu"), texts(form, "languages"));
        assertEquals(List.of("a,b"), texts(form, "overlayMode"));
    }

    @Test
    void jsonValuesAndRepeatedValuesAreLeftAlone() {
        FormData form = new FormData(100);
        form.add("wipePages", "[1,2]");
        form.add("languages", "eng,deu");
        form.add("languages", "fra");
        form.add("counts", "{\"a\":1,\"b\":2}");
        FormCollectionBindingFilter.apply(form, FormCollectionFields.scan(method("handle")));

        assertEquals(List.of("[1,2]"), texts(form, "wipePages"));
        assertEquals(List.of("eng,deu", "fra"), texts(form, "languages"));
        assertEquals(List.of("{\"a\":1,\"b\":2}"), texts(form, "counts"));
    }

    @Test
    void indexedFilePartsJoinTheCollectionInIndexOrder(@TempDir Path dir) throws Exception {
        FormData form = new FormData(100);
        for (int i : new int[] {10, 0, 2}) {
            Path file = Files.writeString(dir.resolve("f" + i), "pdf" + i);
            form.add("fileInput[" + i + "]", file, "f" + i + ".pdf", new CaseInsensitiveMap<>());
        }
        form.add("items[0].name", "kept");
        FormCollectionBindingFilter.apply(form, FormCollectionFields.scan(method("handle")));

        List<String> names = form.get("fileInput").stream().map(FormValue::getFileName).toList();
        assertEquals(List.of("f0.pdf", "f2.pdf", "f10.pdf"), names);
        assertTrue(form.get("fileInput").stream().allMatch(FormValue::isFileItem));
        assertNull(form.get("fileInput[0]"));
        assertEquals(List.of("kept"), texts(form, "items[0].name"));
    }

    @Test
    void indexedPartsAppendAfterPlainOnesAndIndexedTextIsJoined(@TempDir Path dir)
            throws Exception {
        FormData form = new FormData(100);
        Path a = Files.writeString(dir.resolve("a"), "a");
        Path b = Files.writeString(dir.resolve("b"), "b");
        form.add("fileInput", a, "a.pdf", new CaseInsensitiveMap<>());
        form.add("fileInput[0]", b, "b.pdf", new CaseInsensitiveMap<>());
        form.add("wipePages[1]", "4");
        form.add("wipePages[0]", "3");
        FormCollectionBindingFilter.apply(form, FormCollectionFields.scan(method("handle")));

        assertEquals(
                List.of("a.pdf", "b.pdf"),
                form.get("fileInput").stream().map(FormValue::getFileName).toList());
        assertEquals(List.of("3", "4"), texts(form, "wipePages"));
    }

    @Test
    void indexedNamesOfUnknownOrScalarFieldsAreUntouched() {
        FormData form = new FormData(100);
        form.add("overlayMode[0]", "x");
        form.add("unknown[0]", "y");
        FormCollectionBindingFilter.apply(form, FormCollectionFields.scan(method("handle")));

        assertEquals(List.of("x"), texts(form, "overlayMode[0]"));
        assertEquals(List.of("y"), texts(form, "unknown[0]"));
        assertNull(form.get("overlayMode"));
    }

    static class Typed {
        @RestForm FileUpload fileInput;
        @RestForm List<FileUpload> attachments;
        @RestForm int pages;
        @RestForm Integer angle = 90;
        @RestForm Boolean deleteAll;
        @RestForm double scale;
    }

    static class TypedResource {
        public void handle(@BeanParam Typed request) {}
    }

    private static FormCollectionFields typed() throws Exception {
        return FormCollectionFields.scan(TypedResource.class.getMethod("handle", Typed.class));
    }

    private static List<String> errors(FormData form) throws Exception {
        MethodArgumentNotValidException e =
                assertThrows(
                        MethodArgumentNotValidException.class,
                        () -> FormCollectionBindingFilter.apply(form, typed()));
        return e.getBindingResult().getFieldErrors().stream()
                .map(MethodArgumentNotValidException.FieldError::getDefaultMessage)
                .toList();
    }

    @Test
    void scanRecordsScalarAndFileFields() throws Exception {
        FormCollectionFields fields = typed();
        assertEquals(
                Map.of(
                        "pages", int.class,
                        "angle", Integer.class,
                        "deleteAll", Boolean.class,
                        "scale", double.class),
                fields.scalars());
        assertEquals(Set.of("fileInput", "attachments"), fields.files().keySet());
    }

    @Test
    void numbersAndBooleansAreReadTheSpringWay() throws Exception {
        FormData form = new FormData(100);
        form.add("pages", " 1 6 ");
        form.add("angle", "0x5A");
        form.add("deleteAll", " ON ");
        form.add("scale", " 1.5");
        FormCollectionBindingFilter.apply(form, typed());

        assertEquals(List.of("16"), texts(form, "pages"));
        assertEquals(List.of("90"), texts(form, "angle"));
        assertEquals(List.of("true"), texts(form, "deleteAll"));
        assertEquals(List.of("1.5"), texts(form, "scale"));
    }

    @Test
    void blankWrapperIsLeftUnboundAndBlankPrimitiveFails() throws Exception {
        FormData ok = new FormData(100);
        ok.add("angle", "  ");
        ok.add("deleteAll", "");
        FormCollectionBindingFilter.apply(ok, typed());
        assertNull(ok.getFirst("angle"));
        assertNull(ok.getFirst("deleteAll"));

        FormData bad = new FormData(100);
        bad.add("pages", "");
        assertEquals(
                List.of(
                        "Failed to convert property value of type 'java.lang.String' to required"
                                + " type 'int' for property 'pages'; For input string: \"\""),
                errors(bad));
    }

    @Test
    void invalidScalarsReportSpringMessages() throws Exception {
        FormData form = new FormData(100);
        form.add("deleteAll", "zzz");
        form.add("pages", "4.0");
        assertEquals(
                List.of(
                        "Failed to convert property value of type 'java.lang.String' to required"
                                + " type 'java.lang.Boolean' for property 'deleteAll'; Invalid"
                                + " boolean value [zzz]",
                        "Failed to convert property value of type 'java.lang.String' to required"
                                + " type 'int' for property 'pages'; For input string: \"4.0\""),
                errors(form));
    }

    @Test
    void fileFieldWithOnlyTextIsABindingError(@TempDir Path dir) throws Exception {
        FormData form = new FormData(100);
        form.add("fileInput", "abc");
        form.add("attachments", Files.writeString(dir.resolve("a"), "a"), null, headers());
        assertEquals(
                List.of(
                        "Failed to convert property value of type 'java.lang.String' to required"
                                + " type 'org.springframework.web.multipart.MultipartFile[]' for"
                                + " property 'attachments'; Cannot convert value of type"
                                + " 'java.lang.String' to required type"
                                + " 'org.springframework.web.multipart.MultipartFile' for property"
                                + " 'attachments[0]': no matching editors or conversion strategy"
                                + " found",
                        "Failed to convert property value of type 'java.lang.String' to required"
                                + " type 'org.springframework.web.multipart.MultipartFile' for"
                                + " property 'fileInput'; Cannot convert value of type"
                                + " 'java.lang.String' to required type"
                                + " 'org.springframework.web.multipart.MultipartFile' for property"
                                + " 'fileInput': no matching editors or conversion strategy found"),
                errors(form));
    }

    @Test
    void textBesideARealFileIsDropped(@TempDir Path dir) throws Exception {
        FormData form = new FormData(100);
        form.add("attachments", Files.writeString(dir.resolve("a"), "a"), "a.pdf", headers());
        form.add("attachments", "stray");
        FormCollectionBindingFilter.apply(form, typed());

        assertEquals(
                List.of("a.pdf"),
                form.get("attachments").stream().map(FormValue::getFileName).toList());
    }

    private static CaseInsensitiveMap<String> headers() {
        return new CaseInsensitiveMap<>();
    }

    @Test
    void missingContentTypeRuleOnlyCoversFormOnlyEndpoints() {
        assertTrue(MissingContentTypeFilter.consumesOnlyForms(method("handle"), Resource.class));
        assertTrue(MissingContentTypeFilter.consumesOnlyForms(method("forms"), Resource.class));
        assertFalse(MissingContentTypeFilter.consumesOnlyForms(method("json"), Resource.class));
        assertFalse(MissingContentTypeFilter.consumesOnlyForms(method("none"), Resource.class));
    }

    @Consumes("multipart/form-data")
    static class FormResource {
        public void inherited() {}
    }

    @Test
    void classLevelConsumesApplies() throws Exception {
        Method m = FormResource.class.getMethod("inherited");
        assertTrue(MissingContentTypeFilter.consumesOnlyForms(m, FormResource.class));
    }
}
