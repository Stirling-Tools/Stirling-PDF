package stirling.software.common.util;

import java.io.IOException;
import java.sql.SQLException;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.TimeoutException;

import org.springframework.web.ErrorResponse;

import stirling.software.common.util.ExceptionUtils.*;

/** Why a request or job failed, for metrics: tells a user's bad file apart from a fault of ours. */
public enum FailureReason {
    NONE,
    DAMAGED,
    LOCKED,
    WRONG_TYPE,
    INVALID,
    TOO_BIG,
    DISCONNECTED,
    ACCESS,
    CREDITS,
    NOT_FOUND,
    RATE_LIMITED,
    /** A command-line tool is missing or gave up. */
    TOOL,
    TIMEOUT,
    UNAVAILABLE,
    /** Nothing above fits, so most likely a bug. */
    ERROR;

    /** Request attribute for code that answers with an error itself instead of throwing. */
    public static final String REQUEST_ATTRIBUTE = FailureReason.class.getName();

    // Peer-gone connector exceptions by simple name (no container on the classpath); bare
    // java.io.EOFException is left out because PDFBox throws it for truncated user input.
    private static final Set<String> DISCONNECT_TYPES =
            Set.of(
                    "AbortedException",
                    "ClientAbortException",
                    "EofException",
                    "HttpEofException",
                    "AsyncRequestNotUsableException");

    // Their "connection reset" is a server of ours that went away, not the user
    private static final List<String> OUTBOUND_PACKAGES =
            List.of(
                    "org.springframework.dao.",
                    "org.springframework.data.",
                    "org.springframework.web.client.",
                    "io.lettuce.",
                    "software.amazon.awssdk.");

    // Bounded so a cyclic cause chain cannot spin forever
    private static final int MAX_DEPTH = 32;

    public String tag() {
        return name().toLowerCase(Locale.ROOT);
    }

    public static FailureReason of(Throwable failure) {
        Throwable current = failure;
        for (int depth = 0; current != null && depth < MAX_DEPTH; depth++) {
            if (isOutbound(current)) {
                return ERROR;
            }
            FailureReason reason = ofType(current);
            if (reason == null && isDisconnect(current)) {
                reason = DISCONNECTED;
            }
            if (reason == null && current instanceof IOException io) {
                // PDFBox reports damage and passwords as a plain IOException
                IOException typed = ExceptionUtils.handlePdfException(io);
                reason = typed == io ? null : ofType(typed);
            }
            if (reason != null) {
                return reason;
            }
            current = current.getCause();
        }
        return failure instanceof IllegalArgumentException ? INVALID : ERROR;
    }

    public static FailureReason ofStatus(int status) {
        if (status < 400) {
            return NONE;
        }
        return switch (status) {
            case 401, 403 -> ACCESS;
            case 402 -> CREDITS;
            case 404 -> NOT_FOUND;
            case 408, 504 -> TIMEOUT;
            case 413 -> TOO_BIG;
            case 415 -> WRONG_TYPE;
            case 429 -> RATE_LIMITED;
            case 503 -> UNAVAILABLE;
            default -> status < 500 ? INVALID : ERROR;
        };
    }

    /** The user's connection is gone: broken pipe, reset or idle timeout while writing. */
    public static boolean isDisconnect(Throwable failure) {
        if (DISCONNECT_TYPES.contains(failure.getClass().getSimpleName())) {
            return true;
        }
        if (failure.getMessage() == null) {
            return false;
        }
        String message = failure.getMessage().toLowerCase(Locale.ROOT);
        return message.contains("broken pipe")
                || message.contains("connection reset")
                || message.contains("an established connection was aborted");
    }

    private static boolean isOutbound(Throwable failure) {
        String type = failure.getClass().getName();
        return failure instanceof SQLException
                || OUTBOUND_PACKAGES.stream().anyMatch(type::startsWith);
    }

    private static FailureReason ofType(Throwable failure) {
        return switch (failure) {
            case PdfCorruptedException e -> DAMAGED;
            case PdfUnrepairableException e -> DAMAGED;
            case PdfPasswordException e -> LOCKED;
            case PdfEncryptionException e -> LOCKED;
            case RightsManagedInputException e -> LOCKED;
            case CbrFormatException e -> WRONG_TYPE;
            case CbzFormatException e -> WRONG_TYPE;
            case EmlFormatException e -> WRONG_TYPE;
            case StepInputTypeException e -> WRONG_TYPE;
            case OutOfMemoryDpiException e -> TOO_BIG;
            case DecodedStreamTooLargeException e -> TOO_BIG;
            case ComplianceNotMetException e -> INVALID;
            case BaseValidationException e -> INVALID;
            case GhostscriptException e -> TOOL;
            case FfmpegRequiredException e -> TOOL;
            case ToolRequiredException e -> TOOL;
            case ToolFailedException e -> TOOL;
            case TimeoutException e -> TIMEOUT;
            case ErrorResponse e -> ofStatus(e.getStatusCode().value());
            default -> null;
        };
    }
}
