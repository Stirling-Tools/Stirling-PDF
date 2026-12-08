package stirling.software.SPDF.config;

import static org.junit.jupiter.api.Assertions.assertTrue;

import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.List;

import org.junit.jupiter.api.Test;

import stirling.software.SPDF.testutil.ClassScanner;
import stirling.software.common.annotations.AutoJobPostMapping;

/**
 * Build-time guardrail: every {@link AutoJobPostMapping} method must declare an explicit {@code
 * resourceWeight}.
 *
 * <p>The credits interceptor multiplies {@code resourceWeight} into the per-call charge. An
 * endpoint that falls through to the annotation default produces a charge derived from a value
 * nobody chose - silently under- or over-billing depending on the endpoint's true cost. Forcing
 * each method to pick a value from {@link stirling.software.common.enumeration.ResourceWeight}
 * keeps the choice deliberate.
 *
 * <p>The annotation's default is {@link Integer#MIN_VALUE} (a sentinel). Runtime readers clamp the
 * value into {@code [1, 100]}, so a missed declaration can't crash production - this test is the
 * contract, the clamp is the safety net.
 *
 * <p>Lives in {@code :stirling-pdf} (core) because that's the module whose compile classpath
 * transitively sees every other module's controllers ({@code :common}, {@code :proprietary}, and
 * {@code :saas} when enabled).
 */
class AutoJobPostMappingWeightTest {

    private static final String SCAN_BASE_PACKAGE = "stirling.software";

    @Test
    void everyAutoJobPostMappingDeclaresExplicitResourceWeight() throws Exception {
        List<String> offenders = findOffendingMethods();

        assertTrue(
                offenders.isEmpty(),
                () ->
                        "The following @AutoJobPostMapping methods do not declare an explicit"
                                + " resourceWeight. Pick a value from"
                                + " stirling.software.common.enumeration.ResourceWeight (SMALL,"
                                + " MEDIUM, LARGE, XLARGE) and add it to the annotation:\n  - "
                                + String.join("\n  - ", offenders));
    }

    private List<String> findOffendingMethods() {
        List<String> offenders = new ArrayList<>();
        for (Class<?> candidate : scanForCandidateClasses()) {
            for (Method method : candidate.getDeclaredMethods()) {
                AutoJobPostMapping annotation = method.getAnnotation(AutoJobPostMapping.class);
                if (annotation == null) {
                    continue;
                }
                if (annotation.resourceWeight() == Integer.MIN_VALUE) {
                    offenders.add(candidate.getName() + "#" + method.getName());
                }
            }
        }
        return offenders;
    }

    /** Every class under {@link #SCAN_BASE_PACKAGE} whose class file references the annotation. */
    private List<Class<?>> scanForCandidateClasses() {
        return ClassScanner.classesReferencing(SCAN_BASE_PACKAGE, AutoJobPostMapping.class);
    }

    /**
     * Sanity check that the classpath scan returns non-empty; otherwise the main test passes
     * vacuously.
     */
    @Test
    void scannerFindsAtLeastOneAutoJobPostMapping() throws Exception {
        long count =
                scanForCandidateClasses().stream()
                        .flatMap(c -> java.util.Arrays.stream(c.getDeclaredMethods()))
                        .filter(m -> m.isAnnotationPresent(AutoJobPostMapping.class))
                        .count();

        assertTrue(
                count > 10,
                () ->
                        "Expected the classpath scan to find many @AutoJobPostMapping methods but"
                                + " found only "
                                + count
                                + ". Scanner regression?");
    }
}
