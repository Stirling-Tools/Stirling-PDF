package stirling.software.proprietary.controller.api;

import java.time.Duration;
import java.time.Instant;
import java.util.*;

import org.eclipse.microprofile.openapi.annotations.tags.Tag;
import org.jboss.resteasy.reactive.RestQuery;

import jakarta.annotation.security.RolesAllowed;
import jakarta.ws.rs.DefaultValue;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.Path;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.web.ResponseEntity;
import stirling.software.proprietary.audit.AuditEventType;
import stirling.software.proprietary.model.security.PersistentAuditEvent;
import stirling.software.proprietary.repository.PersistentAuditEventRepository;
import stirling.software.proprietary.security.config.EnterpriseEndpoint;

import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;

/** REST API controller for usage analytics data used by React frontend. */
@Slf4j
@stirling.software.common.annotations.HttpEndpoint
@Path("/api/v1/proprietary/ui-data")
@Tag(
        name = "Proprietary UI Data",
        description =
                """
                Enterprise user interface data services for commercial deployments and advanced business features.

                This endpoint group provides enhanced data services for commercial and enterprise features,
                supporting advanced business workflows and professional-grade functionality.

                Common use cases:
                • Enterprise-grade dashboards, multi-tenant deployment, and business intelligence
                • Organizational hierarchy management and commercial feature licensing
                • Professional support integration and advanced workflow automation

                Business applications:
                • ERP integration, CRM development, and executive reporting dashboards
                • Multi-subsidiary management, professional service delivery, and compliance interfaces

                Operational scenarios:
                • Large-scale deployment management and white-label solution development
                • Advanced system integration and commercial feature rollout

                Target users: Enterprise administrators, business analysts, and organizations utilizing
                commercial features and advanced business capabilities.
                """)
@RolesAllowed({"ROLE_ADMIN"})
@RequiredArgsConstructor
@EnterpriseEndpoint
public class UsageRestController {

    private final PersistentAuditEventRepository auditRepository;
    private final ObjectMapper objectMapper;

    /**
     * Get endpoint statistics derived from audit events. This endpoint analyzes audit events
     * filtered by type to generate usage statistics.
     *
     * @param limit Optional limit on number of endpoints to return
     * @param dataType Type of data to include: "all" (default), "api" (operational endpoints), or
     *     "ui" (UI data endpoints)
     * @param days Lookback window in days (default 30, clamped to 1-365)
     * @return Endpoint statistics response
     */
    @GET
    @Path("/usage-endpoint-statistics")
    public ResponseEntity<EndpointStatisticsResponse> getEndpointStatistics(
            @RestQuery Integer limit,
            @RestQuery @DefaultValue("all") String dataType,
            @RestQuery @DefaultValue("30") Integer days) {

        int lookbackDays = Math.clamp(days, 1, 365);

        // Get audit events filtered by type
        List<PersistentAuditEvent> events = getEventsByDataType(dataType, lookbackDays);

        // Count visits per endpoint
        Map<String, Long> endpointCounts = new HashMap<>();

        for (PersistentAuditEvent event : events) {
            String endpoint = extractEndpointFromAuditData(event.getData());
            if (endpoint != null) {
                endpointCounts.merge(endpoint, 1L, Long::sum);
            }
        }

        // Calculate totals
        long totalVisits = endpointCounts.values().stream().mapToLong(Long::longValue).sum();
        int totalEndpoints = endpointCounts.size();

        // Convert to list and sort by visit count (descending)
        List<EndpointStatistic> statistics =
                endpointCounts.entrySet().stream()
                        .map(
                                entry -> {
                                    String endpoint = entry.getKey();
                                    long visits = entry.getValue();
                                    double percentage =
                                            totalVisits > 0 ? (visits * 100.0 / totalVisits) : 0.0;

                                    return EndpointStatistic.builder()
                                            .endpoint(endpoint)
                                            .visits((int) visits)
                                            .percentage(Math.round(percentage * 10.0) / 10.0)
                                            .build();
                                })
                        .sorted(Comparator.comparingInt(EndpointStatistic::getVisits).reversed())
                        .toList();

        // Apply limit if specified
        if (limit != null && limit > 0 && statistics.size() > limit) {
            statistics = statistics.subList(0, limit);
        }

        EndpointStatisticsResponse response =
                EndpointStatisticsResponse.builder()
                        .endpoints(statistics)
                        .totalEndpoints(totalEndpoints)
                        .totalVisits((int) totalVisits)
                        .build();

        return ResponseEntity.ok(response);
    }

    /**
     * Extract the endpoint path from the audit event's data field. The data field contains JSON
     * with an "endpoint" or "path" key.
     *
     * @param dataJson JSON string from audit event
     * @return Endpoint path or null if not found
     */
    private String extractEndpointFromAuditData(String dataJson) {
        if (dataJson == null || dataJson.isEmpty()) {
            return null;
        }

        try {
            @SuppressWarnings("unchecked")
            Map<String, Object> data = objectMapper.readValue(dataJson, Map.class);

            // Try common keys for endpoint path
            Object endpoint = data.get("endpoint");
            if (endpoint != null) {
                return normalizeEndpoint(endpoint.toString());
            }

            Object path = data.get("path");
            if (path != null) {
                return normalizeEndpoint(path.toString());
            }

            // Fallback: check if there's a request-related key
            Object requestUri = data.get("requestUri");
            if (requestUri != null) {
                return normalizeEndpoint(requestUri.toString());
            }

        } catch (JacksonException e) {
            log.debug("Failed to parse audit data JSON: {}", dataJson, e);
        }

        return null;
    }

    /**
     * Normalize endpoint paths by removing query strings and standardizing format.
     *
     * @param endpoint Raw endpoint path
     * @return Normalized endpoint path
     */
    private String normalizeEndpoint(String endpoint) {
        if (endpoint == null) {
            return null;
        }

        // Remove query string
        int queryIndex = endpoint.indexOf('?');
        if (queryIndex != -1) {
            endpoint = endpoint.substring(0, queryIndex);
        }

        // Ensure it starts with /
        if (!endpoint.startsWith("/")) {
            endpoint = "/" + endpoint;
        }

        return endpoint;
    }

    /**
     * Get audit events filtered by data type. UI = UI_DATA events. API = everything except UI_DATA.
     *
     * @param dataType "all", "api" (not UI_DATA), or "ui" (UI_DATA only)
     * @param days lookback window in days
     * @return List of audit events matching the data type filter
     */
    private List<PersistentAuditEvent> getEventsByDataType(String dataType, int days) {
        Instant start = Instant.now().minus(Duration.ofDays(days));

        if ("all".equalsIgnoreCase(dataType)) {
            return auditRepository.findByTimestampAfter(start);
        } else if ("ui".equalsIgnoreCase(dataType)) {
            // UI data endpoints only
            return auditRepository.findByTypeAndTimestampAfterForExport(
                    AuditEventType.UI_DATA.name(), start);
        } else if ("api".equalsIgnoreCase(dataType)) {
            // API = everything except UI_DATA (queried at DB level, not filtered in-memory)
            return auditRepository.findAllExceptTypeAndTimestampAfterForExport(
                    AuditEventType.UI_DATA.name(), start);
        }

        return new ArrayList<>();
    }

    // DTOs for response formatting

    @lombok.Data
    @lombok.Builder
    public static class EndpointStatisticsResponse {
        private List<EndpointStatistic> endpoints;
        private int totalEndpoints;
        private int totalVisits;
    }

    @lombok.Data
    @lombok.Builder
    public static class EndpointStatistic {
        private String endpoint;
        private int visits;
        private double percentage;
    }
}
