package stirling.software.common.configuration;

/**
 * Creates PostHog clients on demand. The created client owns its queue thread and must be {@link
 * PostHogCaptureClient#shutdown() shutdown} by the caller that created it.
 */
@FunctionalInterface
public interface PostHogClientFactory {

    PostHogCaptureClient create();
}
