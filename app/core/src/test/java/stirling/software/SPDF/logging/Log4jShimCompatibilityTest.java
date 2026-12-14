package stirling.software.SPDF.logging;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.lang.reflect.Constructor;
import java.lang.reflect.Method;

import org.apache.logging.log4j.LogManager;
import org.apache.logging.log4j.Logger;
import org.apache.logging.log4j.util.Unbox;
import org.apache.poi.hslf.usermodel.HSLFShape;
import org.apache.poi.hslf.usermodel.HSLFSlide;
import org.apache.poi.hslf.usermodel.HSLFSlideShow;
import org.apache.poi.hslf.usermodel.HSLFTextShape;
import org.apache.poi.hssf.usermodel.HSSFWorkbook;
import org.apache.poi.hwpf.HWPFDocument;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.Test;
import org.springframework.boot.logging.LoggingSystem;
import org.springframework.util.ClassUtils;

/**
 * Guards the POI/log4j-shim boundary: POI deserialization and logging must work without log4j-api,
 * and Boot must keep selecting Logback rather than discovering a log4j2 core.
 */
class Log4jShimCompatibilityTest {

    @Test
    void xssfRoundTripSurvivesTheShim() throws Exception {
        try (XSSFWorkbook workbook = new XSSFWorkbook()) {
            Sheet sheet = workbook.createSheet("s");
            sheet.createRow(0).createCell(0).setCellValue("hello-xlsx");
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            workbook.write(out);

            try (XSSFWorkbook read =
                    new XSSFWorkbook(new ByteArrayInputStream(out.toByteArray()))) {
                assertThat(read.getSheetAt(0).getRow(0).getCell(0).getStringCellValue())
                        .isEqualTo("hello-xlsx");
            }
        }
    }

    @Test
    void hssfRoundTripSurvivesTheShim() throws Exception {
        try (HSSFWorkbook workbook = new HSSFWorkbook()) {
            Sheet sheet = workbook.createSheet("s");
            sheet.createRow(1).createCell(2).setCellValue("hello-xls");
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            workbook.write(out);

            try (HSSFWorkbook read =
                    new HSSFWorkbook(new ByteArrayInputStream(out.toByteArray()))) {
                assertThat(read.getSheetAt(0).getRow(1).getCell(2).getStringCellValue())
                        .isEqualTo("hello-xls");
            }
        }
    }

    @Test
    void hwpfReadWriteReadSurvivesTheShim() throws Exception {
        try (InputStream in = getClass().getResourceAsStream("/hwpf/sample.doc")) {
            assertThat(in).as("hwpf fixture").isNotNull();
            try (HWPFDocument document = new HWPFDocument(in)) {
                assertThat(document.getRange().text()).contains("hello hwpf");
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                document.write(out);

                try (HWPFDocument read =
                        new HWPFDocument(new ByteArrayInputStream(out.toByteArray()))) {
                    assertThat(read.getRange().text()).contains("hello hwpf");
                }
            }
        }
    }

    @Test
    void hslfCreateWriteReadSurvivesTheShim() throws Exception {
        try (HSLFSlideShow slideshow = new HSLFSlideShow()) {
            HSLFSlide slide = slideshow.createSlide();
            slide.addTitle().setText("hello-ppt");
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            slideshow.write(out);

            try (HSLFSlideShow read =
                    new HSLFSlideShow(new ByteArrayInputStream(out.toByteArray()))) {
                String text = null;
                for (HSLFShape shape : read.getSlides().get(0).getShapes()) {
                    if (shape instanceof HSLFTextShape textShape) {
                        text = textShape.getText();
                    }
                }
                assertThat(text).contains("hello-ppt");
            }
        }
    }

    @Test
    void poiNoOpLoggerImplementsTheShimInterfaceDefaults() throws Exception {
        Class<?> noOpClass = Class.forName("org.apache.poi.logging.NoOpLogger");
        Constructor<?> constructor = noOpClass.getDeclaredConstructor();
        constructor.setAccessible(true);
        Object noOp = constructor.newInstance();

        assertThat(noOp).isInstanceOf(Logger.class);
        Logger logger = (Logger) noOp;
        assertThatCode(
                        () -> {
                            logger.atDebug().log("noop-debug-{}", Unbox.box(7));
                            logger.warn("noop-warn");
                            logger.error(
                                    "noop-error-{}", "x", new IllegalStateException("expected"));
                        })
                .doesNotThrowAnyException();
        assertThat(LogManager.getLogger(Log4jShimCompatibilityTest.class)).isNotNull();
    }

    @Test
    void logbackStaysTheSelectedLoggingSystem() {
        ClassLoader classLoader = getClass().getClassLoader();

        LoggingSystem system = LoggingSystem.get(classLoader);

        assertThat(system.getClass().getSimpleName()).isEqualTo("LogbackLoggingSystem");
        assertThat(
                        ClassUtils.isPresent(
                                "org.apache.logging.log4j.core.impl.Log4jContextFactory",
                                classLoader))
                .isFalse();
        assertThat(ClassUtils.isPresent("org.apache.logging.log4j.spi.AbstractLogger", classLoader))
                .isFalse();
        assertThat(ClassUtils.isPresent("org.apache.logging.log4j.core.LoggerContext", classLoader))
                .isFalse();
    }

    @Test
    void jbossLoggingFallsBackToSlf4j() throws Exception {
        Class<?> loggerClass = Class.forName("org.jboss.logging.Logger");
        Object logger = loggerClass.getMethod("getLogger", String.class).invoke(null, "shim-test");
        Method info = loggerClass.getMethod("info", Object.class);
        assertThatCode(() -> info.invoke(logger, "jboss-info")).doesNotThrowAnyException();

        Class<?> providers = Class.forName("org.jboss.logging.LoggerProviders");
        var field = providers.getDeclaredField("PROVIDER");
        field.setAccessible(true);
        Object provider = field.get(null);
        assertThat(provider.getClass().getName()).contains("Slf4j");
    }
}
