package stirling.software.common.util;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.InvalidPathException;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;

import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilderFactory;
import javax.xml.parsers.ParserConfigurationException;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.util.FileSystemUtils;
import org.xml.sax.SAXException;

import com.code_intelligence.jazzer.api.FuzzedDataProvider;
import com.code_intelligence.jazzer.junit.FuzzTest;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.api.converters.EmlToPdfRequest;
import stirling.software.common.service.SsrfProtectionService;
import stirling.software.common.service.SsrfProtectionService.SsrfProtectionLevel;

class UntrustedInputFuzzTest {

    private static final Pattern SCRIPT_TAG =
            Pattern.compile("<\\s*(?:[a-z0-9_-]+:)?script\\b", Pattern.CASE_INSENSITIVE);
    // javascript: as an attribute value; plain text containing it is harmless
    private static final Pattern SCRIPT_URL_ATTR =
            Pattern.compile("=\\s*[\"']?\\s*javascript:", Pattern.CASE_INSENSITIVE);

    private static Path tempDir;
    private static TempFileManager tempFileManager;
    private static SvgSanitizer svgSanitizer;
    private static CustomHtmlSanitizer htmlSanitizer;

    @BeforeAll
    static void setUp() throws IOException {
        tempDir = Files.createTempDirectory("fuzz-");
        ApplicationProperties props = new ApplicationProperties();
        // MAX allows only data: and fragment URLs, so no DNS lookups while fuzzing
        props.getSystem().getHtml().getUrlSecurity().setLevel(SsrfProtectionLevel.MAX);
        props.getSystem().getTempFileManagement().setBaseTmpDir(tempDir.toString());
        SsrfProtectionService ssrf = new SsrfProtectionService(props);
        svgSanitizer = new SvgSanitizer(ssrf, props);
        htmlSanitizer = new CustomHtmlSanitizer(ssrf, props);
        tempFileManager = new TempFileManager(new TempFileRegistry(), props);
    }

    @AfterAll
    static void tearDown() throws IOException {
        FileSystemUtils.deleteRecursively(tempDir);
    }

    @FuzzTest(maxDuration = "2m")
    void sanitizedSvgHasNoScript(FuzzedDataProvider data) {
        byte[] svg = data.consumeRemainingAsBytes();
        try {
            byte[] out = svgSanitizer.sanitize(svg);
            if (hasScriptElement(out)) {
                throw new AssertionError(
                        "script element survived SVG sanitising: "
                                + new String(out, StandardCharsets.UTF_8));
            }
        } catch (IOException | ExceptionUtils.BaseValidationException expected) {
            // malformed SVG is rejected
        }
    }

    // Checks parsed elements so a comment mentioning <script> is not a false positive
    private static boolean hasScriptElement(byte[] svg) throws IOException {
        try {
            DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
            factory.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true);
            factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
            factory.setXIncludeAware(false);
            factory.setExpandEntityReferences(false);
            factory.setNamespaceAware(true);
            return factory.newDocumentBuilder()
                            .parse(new ByteArrayInputStream(svg))
                            .getElementsByTagNameNS("*", "script")
                            .getLength()
                    > 0;
        } catch (SAXException unparseable) {
            // Output that is not well-formed XML is not rendered as SVG
            return false;
        } catch (ParserConfigurationException e) {
            throw new IllegalStateException(e);
        }
    }

    @FuzzTest(maxDuration = "2m")
    void sanitizedHtmlHasNoScript(FuzzedDataProvider data) {
        String out = htmlSanitizer.sanitize(data.consumeRemainingAsString());
        if (SCRIPT_TAG.matcher(out).find() || SCRIPT_URL_ATTR.matcher(out).find()) {
            throw new AssertionError("script survived HTML sanitising: " + out);
        }
    }

    @FuzzTest(maxDuration = "2m")
    void parsesArbitraryEmail(FuzzedDataProvider data) {
        EmlToPdfRequest request = new EmlToPdfRequest();
        request.setIncludeAttachments(data.consumeBoolean());
        try {
            EmlParser.extractEmailContent(data.consumeRemainingAsBytes(), request, htmlSanitizer);
        } catch (IOException | ExceptionUtils.BaseValidationException expected) {
            // malformed mail is rejected
        }
    }

    @FuzzTest(maxDuration = "2m")
    void extractsArbitraryZip(FuzzedDataProvider data) throws IOException {
        byte[] bytes = data.consumeRemainingAsBytes();
        ByteArrayResource zip =
                new ByteArrayResource(bytes) {
                    @Override
                    public String getFilename() {
                        return "input.zip";
                    }
                };
        List<TempFile> created = new ArrayList<>();
        try {
            ZipExtractionUtils.extractZip(zip, tempFileManager, created::add);
        } catch (IOException
                | ExceptionUtils.BaseValidationException
                | SecurityException
                | InvalidPathException expected) {
            // malformed, oversized or zip-slip archives are rejected
        } finally {
            created.forEach(TempFile::close);
        }
    }
}
