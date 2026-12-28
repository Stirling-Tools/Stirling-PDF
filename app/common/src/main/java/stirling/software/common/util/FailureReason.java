package stirling.software.common.util;

import java.io.IOException;
import java.util.Locale;
import java.util.Objects;
import java.util.concurrent.TimeoutException;

import org.springframework.web.ErrorResponse;

import stirling.software.common.util.ExceptionUtils.*;

/** Why a request or job failed, for metrics: tells a user's bad file apart from a fault of ours. */
public enum FailureReason {
    NONE,
    DAMAGED,
    LOCKED,
    WRONG_TYPE,
    TOO_BIG,
    INVALID,
    DISCONNECTED,
    TOOL,
    TIMEOUT,
    UNAVAILABLE,
    ERROR;

    public String tag() {
        return name().toLowerCase(Locale.ROOT);
    }

    public static FailureReason of(Throwable failure) {
        return org.apache.commons.lang3.exception.ExceptionUtils.getThrowableList(failure).stream()
                .map(FailureReason::ofType)
                .filter(Objects::nonNull)
                .findFirst()
                .orElse(failure instanceof IllegalArgumentException ? INVALID : ERROR);
    }

    public static FailureReason ofStatus(int status) {
        if (status < 400) {
            return NONE;
        }
        return switch (status) {
            case 408, 504 -> TIMEOUT;
            case 413 -> TOO_BIG;
            case 415 -> WRONG_TYPE;
            case 503 -> UNAVAILABLE;
            default -> status < 500 ? INVALID : ERROR;
        };
    }

    private static FailureReason ofType(Throwable failure) {
        return switch (failure) {
            case PdfCorruptedException _, PdfUnrepairableException _ -> DAMAGED;
            case PdfPasswordException _, PdfEncryptionException _ -> LOCKED;
            case RightsManagedInputException _ -> LOCKED;
            case CbrFormatException _, CbzFormatException _ -> WRONG_TYPE;
            case EmlFormatException _, StepInputTypeException _ -> WRONG_TYPE;
            case OutOfMemoryDpiException _, DecodedStreamTooLargeException _ -> TOO_BIG;
            case ComplianceNotMetException _, BaseValidationException _ -> INVALID;
            case GhostscriptException _, FfmpegRequiredException _ -> TOOL;
            case ToolRequiredException _, ToolFailedException _ -> TOOL;
            case TimeoutException _ -> TIMEOUT;
            case ErrorResponse response -> ofStatus(response.getStatusCode().value());
            case IOException plain -> ofPdfBox(plain);
            default -> null;
        };
    }

    /** PDFBox reports damage and passwords as a plain IOException. */
    private static FailureReason ofPdfBox(IOException plain) {
        IOException typed = ExceptionUtils.handlePdfException(plain);
        return typed == plain ? null : ofType(typed);
    }
}
