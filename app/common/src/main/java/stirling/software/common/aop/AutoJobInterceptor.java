package stirling.software.common.aop;

import java.io.IOException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Supplier;

import org.slf4j.MDC;

import jakarta.annotation.Priority;
import jakarta.enterprise.inject.Instance;
import jakarta.inject.Inject;
import jakarta.interceptor.AroundInvoke;
import jakarta.interceptor.Interceptor;
import jakarta.interceptor.InvocationContext;
import jakarta.servlet.http.HttpServletRequest;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.model.api.PDFFile;
import stirling.software.common.service.FileStorage;
import stirling.software.common.service.JobExecutorService;
import stirling.software.common.service.JobOwnershipService;
import stirling.software.common.util.Beans;
import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.RequestParameters;

/** Runs {@link AutoJobPostMapping} endpoints through {@link JobExecutorService}. */
@AutoJobPostMapping
@Interceptor
// Inside Quarkus validation (4800) like Spring binding; outside PreAuthorize/Enterprise as before
@Priority(Interceptor.Priority.PLATFORM_AFTER + 801)
@Slf4j
public class AutoJobInterceptor {

    private static final Duration RETRY_BASE_DELAY = Duration.ofMillis(100);

    private static final String AUDIT_PRINCIPAL_MDC_KEY = "auditPrincipal";

    private final JobExecutorService jobExecutorService;
    private final HttpServletRequest request;
    private final FileStorage fileStorage;
    private final Instance<JobOwnershipService> jobOwnershipServices;

    @Inject
    public AutoJobInterceptor(
            JobExecutorService jobExecutorService,
            HttpServletRequest request,
            FileStorage fileStorage,
            Instance<JobOwnershipService> jobOwnershipServices) {
        this.jobExecutorService = jobExecutorService;
        this.request = request;
        this.fileStorage = fileStorage;
        this.jobOwnershipServices = jobOwnershipServices;
    }

    @AroundInvoke
    public Object wrapWithJobExecution(InvocationContext joinPoint) throws Exception {
        AutoJobPostMapping autoJobPostMapping = binding(joinPoint);
        boolean async = Boolean.parseBoolean(RequestParameters.get(request, "async"));
        log.debug(
                "AutoJobAspect: Processing {} {} with async={}",
                request.getMethod(),
                request.getRequestURI(),
                async);
        long timeout = autoJobPostMapping.timeout();
        int retryCount = autoJobPostMapping.retryCount();
        boolean trackProgress = autoJobPostMapping.trackProgress();

        log.debug(
                "AutoJobPostMapping execution with async={}, timeout={}, retryCount={},"
                        + " trackProgress={}",
                async,
                timeout > 0 ? timeout : "default",
                retryCount,
                trackProgress);

        // Process arguments in-place to avoid type mismatch issues
        List<String> inputCopies = new ArrayList<>();
        Object[] args;
        try {
            args = processArgsInPlace(joinPoint.getParameters(), async, inputCopies);
        } catch (RuntimeException failure) {
            discardInputCopies(inputCopies);
            throw failure;
        }

        // Extract queueable and resourceWeight parameters and validate
        boolean queueable = autoJobPostMapping.queueable();
        int resourceWeight = Math.max(1, Math.min(100, autoJobPostMapping.resourceWeight()));

        // Integrate with the JobExecutorService
        if (retryCount <= 1) {
            // No retries needed, simple execution
            return jobExecutorService.runJobGeneric(
                    async,
                    wrapWithMDC(
                            () -> {
                                try {
                                    // Note: Progress tracking is handled in
                                    // TaskManager/JobExecutorService
                                    // The trackProgress flag controls whether detailed progress is
                                    // stored
                                    // for REST API queries, not WebSocket notifications
                                    return proceed(joinPoint, args);
                                } catch (Throwable ex) {
                                    log.error(
                                            "AutoJobAspect caught exception during job execution: {}",
                                            ex.getMessage(),
                                            ex);
                                    // Rethrow RuntimeException as-is to preserve exception type
                                    if (ex instanceof RuntimeException) {
                                        throw (RuntimeException) ex;
                                    }
                                    // Wrap checked exceptions - GlobalExceptionHandler will unwrap
                                    // BaseAppException
                                    throw new RuntimeException(ex);
                                }
                            }),
                    timeout,
                    queueable,
                    resourceWeight);
        } else {
            // Use retry logic
            return executeWithRetries(
                    joinPoint,
                    args,
                    async,
                    timeout,
                    retryCount,
                    trackProgress,
                    queueable,
                    resourceWeight);
        }
    }

    private Object executeWithRetries(
            InvocationContext joinPoint,
            Object[] args,
            boolean async,
            long timeout,
            int maxRetries,
            boolean trackProgress,
            boolean queueable,
            int resourceWeight)
            throws Exception {

        // Keep jobId reference for progress tracking in TaskManager
        AtomicReference<String> jobIdRef = new AtomicReference<>();

        return jobExecutorService.runJobGeneric(
                async,
                wrapWithMDC(
                        () -> {
                            // Use iterative approach instead of recursion to avoid stack overflow
                            Throwable lastException = null;

                            // Attempt counter starts at 1 for first try
                            for (int currentAttempt = 1;
                                    currentAttempt <= maxRetries;
                                    currentAttempt++) {
                                try {
                                    if (trackProgress && async) {
                                        // Get jobId for progress tracking in TaskManager
                                        // This enables REST API progress queries, not WebSocket
                                        if (jobIdRef.get() == null) {
                                            jobIdRef.set(getJobIdFromContext());
                                        }
                                        String jobId = jobIdRef.get();
                                        if (jobId != null) {
                                            log.debug(
                                                    "Tracking progress for job {} (attempt {}/{})",
                                                    jobId,
                                                    currentAttempt,
                                                    maxRetries);
                                            // Progress is tracked in TaskManager for REST API
                                            // access
                                            // No WebSocket notifications sent here
                                        }
                                    }

                                    // Attempt to execute the operation
                                    return proceed(joinPoint, args);

                                } catch (Throwable ex) {
                                    lastException = ex;
                                    log.error(
                                            "AutoJobAspect caught exception during job execution (attempt"
                                                    + " {}/{}): {}",
                                            currentAttempt,
                                            maxRetries,
                                            ex.getMessage(),
                                            ex);

                                    // Check if we should retry
                                    if (currentAttempt < maxRetries) {
                                        log.info(
                                                "Retrying operation, attempt {}/{}",
                                                currentAttempt + 1,
                                                maxRetries);

                                        if (trackProgress && async) {
                                            String jobId = jobIdRef.get();
                                            if (jobId != null) {
                                                log.debug(
                                                        "Recording retry attempt for job {} in TaskManager",
                                                        jobId);
                                                // Retry info is tracked in TaskManager for REST API
                                                // access
                                            }
                                        }

                                        // Use sleep for retry delay
                                        // For sync jobs, both sleep and async are blocking at this
                                        // point
                                        // For async jobs, the delay occurs in the executor thread
                                        long delayMs = RETRY_BASE_DELAY.toMillis() * currentAttempt;

                                        try {
                                            Thread.sleep(delayMs);
                                        } catch (InterruptedException e) {
                                            Thread.currentThread().interrupt();
                                            log.debug(
                                                    "Retry delay interrupted for attempt {}/{}",
                                                    currentAttempt,
                                                    maxRetries);
                                            break;
                                        }
                                    } else {
                                        // No more retries, we'll throw the exception after the loop
                                        break;
                                    }
                                }
                            }

                            // If we get here, all retries failed
                            if (lastException != null) {
                                // Rethrow RuntimeException as-is to preserve exception type
                                if (lastException instanceof RuntimeException) {
                                    throw (RuntimeException) lastException;
                                }
                                // Wrap checked exceptions - GlobalExceptionHandler will unwrap
                                // BaseAppException
                                throw new RuntimeException(
                                        "Job failed after "
                                                + maxRetries
                                                + " attempts: "
                                                + lastException.getMessage(),
                                        lastException);
                            }

                            // This should never happen if lastException is properly tracked
                            throw new RuntimeException("Job failed but no exception was recorded");
                        }),
                timeout,
                queueable,
                resourceWeight);
    }

    /**
     * Processes arguments in-place to handle file resolution and async file persistence. This
     * approach avoids type mismatch issues by modifying the original objects directly.
     *
     * @param originalArgs The original arguments
     * @param async Whether this is an async operation
     * @return The original array with processed arguments
     */
    private Object[] processArgsInPlace(
            Object[] originalArgs, boolean async, List<String> inputCopies) {
        if (originalArgs == null || originalArgs.length == 0) {
            return originalArgs;
        }

        // Process all arguments in-place
        for (int i = 0; i < originalArgs.length; i++) {
            Object arg = originalArgs[i];

            if (arg instanceof PDFFile pdfFile) {
                // Case 1: fileId is provided but no fileInput
                if (pdfFile.getFileInput() == null && pdfFile.getFileId() != null) {
                    try {
                        log.debug("Using fileId {} to get file content", pdfFile.getFileId());
                        MultipartFile file = fileStorage.retrieveFile(pdfFile.getFileId());
                        if (async) {
                            // The stored file is read lazily, and the source may expire or be
                            // deleted while the job is queued, so the job gets its own copy.
                            String copyId = fileStorage.storeFile(file);
                            inputCopies.add(copyId);
                            recordPendingInputFile(copyId);
                            file = fileStorage.retrieveFile(copyId);
                        }
                        pdfFile.setFileInput(file);
                    } catch (Exception e) {
                        throw new RuntimeException(
                                "Failed to resolve file by ID: " + pdfFile.getFileId(), e);
                    }
                }
                // Case 2: For async requests, we need to make a copy of the MultipartFile
                else if (async && pdfFile.getFileInput() != null) {
                    try {
                        log.debug("Making persistent copy of uploaded file for async processing");
                        MultipartFile originalFile = pdfFile.getFileInput();
                        String fileId = fileStorage.storeFile(originalFile);
                        inputCopies.add(fileId);

                        // Store the fileId for later reference
                        pdfFile.setFileId(fileId);
                        recordPendingInputFile(fileId);

                        // Replace the original MultipartFile with our persistent copy
                        MultipartFile persistentFile = fileStorage.retrieveFile(fileId);
                        pdfFile.setFileInput(persistentFile);

                        log.debug("Created persistent file copy with fileId: {}", fileId);
                    } catch (IOException e) {
                        throw new RuntimeException(
                                "Failed to create persistent copy of uploaded file", e);
                    }
                }
            }
        }

        return originalArgs;
    }

    private void discardInputCopies(List<String> inputCopies) {
        for (String fileId : inputCopies) {
            try {
                if (!fileStorage.deleteFileAsSystem(fileId)) {
                    log.warn("Could not delete failed input copy {}", fileId);
                }
            } catch (RuntimeException cleanupFailure) {
                log.warn(
                        "Could not delete failed input copy {}: {}",
                        fileId,
                        cleanupFailure.getMessage());
            }
        }
    }

    /**
     * Queue an input copy for attribution to the job. The job id does not exist yet at this point,
     * so {@link JobExecutorService} drains this list once it mints one.
     */
    @SuppressWarnings("unchecked")
    private void recordPendingInputFile(String fileId) {
        try {
            Object existing = request.getAttribute(JobExecutorService.PENDING_INPUT_FILE_IDS_ATTR);
            List<String> ids;
            if (existing instanceof List<?> list) {
                ids = (List<String>) list;
            } else {
                ids = new ArrayList<>();
                request.setAttribute(JobExecutorService.PENDING_INPUT_FILE_IDS_ATTR, ids);
            }
            ids.add(fileId);
        } catch (RuntimeException ex) {
            // Without a bound request the copy cannot be attributed; the periodic sweep is the
            // only backstop, so make the miss visible rather than silently leaking the file.
            log.warn("Could not record input copy {} for cleanup: {}", fileId, ex.getMessage());
        }
    }

    private static AutoJobPostMapping binding(InvocationContext ctx) {
        AutoJobPostMapping onMethod = ctx.getMethod().getAnnotation(AutoJobPostMapping.class);
        if (onMethod != null) {
            return onMethod;
        }
        for (java.lang.annotation.Annotation a : ctx.getInterceptorBindings()) {
            if (a instanceof AutoJobPostMapping mapping) {
                return mapping;
            }
        }
        return ctx.getTarget().getClass().getAnnotation(AutoJobPostMapping.class);
    }

    private static Object proceed(InvocationContext ctx, Object[] args) throws Exception {
        ctx.setParameters(args);
        return ctx.proceed();
    }

    private String getJobIdFromContext() {
        try {
            return (String) request.getAttribute("jobId");
        } catch (Exception e) {
            log.debug("Could not retrieve job ID from context: {}", e.getMessage());
            return null;
        }
    }

    /**
     * Wraps a supplier to propagate MDC context to background threads. Captures MDC on request
     * thread and restores it in the background thread. Ensures proper cleanup to prevent context
     * leakage across jobs in thread pools.
     */
    private <T> Supplier<T> wrapWithMDC(Supplier<T> supplier) {
        final Map<String, String> captured = MDC.getCopyOfContextMap();
        final JobOwnershipService jobOwnershipService = Beans.getIfAvailable(jobOwnershipServices);
        final String caller =
                jobOwnershipService != null
                        ? jobOwnershipService.getCurrentUserId().orElse(null)
                        : null;
        // Jobs run off the request thread, where FormFields cannot see the request otherwise
        final org.jboss.resteasy.reactive.server.core.multipart.FormData form =
                stirling.software.common.web.FormFields.capture();
        final Supplier<T> body =
                form == null
                        ? supplier
                        : () -> stirling.software.common.web.FormFields.withForm(form, supplier);
        return () -> {
            final Map<String, String> previous = MDC.getCopyOfContextMap();
            try {
                // Set the captured context (or clear if none was captured)
                if (captured != null) {
                    MDC.setContextMap(new HashMap<>(captured));
                } else {
                    MDC.clear();
                }
                if (caller != null && MDC.get(AUDIT_PRINCIPAL_MDC_KEY) == null) {
                    MDC.put(AUDIT_PRINCIPAL_MDC_KEY, caller);
                }
                return body.get();
            } finally {
                // Restore previous state (or clear if there was none)
                if (previous != null) {
                    MDC.setContextMap(previous);
                } else {
                    MDC.clear();
                }
            }
        };
    }
}
