package stirling.software.proprietary.cluster.valkey;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import io.lettuce.core.SetArgs;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.cluster.JobStore;
import stirling.software.common.cluster.JobStoreEntry;

import tools.jackson.core.JacksonException;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

/**
 * One hash per job plus a fileId to jobId index. Atomic on standalone/sentinel via one Lua script;
 * on cluster those keys are cross-slot, so writes are separate and hash-first to keep tears benign.
 */
@RequiredArgsConstructor
@Slf4j
public class ValkeyJobStore implements JobStore {

    private static final String JOB_PREFIX = "stirling:job:";
    private static final String FILE_INDEX_PREFIX = "stirling:file2job:";

    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static final TypeReference<List<String>> LIST_STRING =
            new TypeReference<List<String>>() {};
    private static final TypeReference<Map<String, String>> MAP_STRING =
            new TypeReference<Map<String, String>>() {};

    // Atomic HSET+PEXPIRE: the hash must never exist without a TTL.
    private static final ValkeyScript HSET_WITH_TTL =
            ValkeyScript.of(
                    "redis.call('HSET', KEYS[1], unpack(ARGV, 2));"
                            + " redis.call('PEXPIRE', KEYS[1], ARGV[1]); return 1");

    // Value-guarded delete: never removes an index row a newer job already owns.
    private static final ValkeyScript DEL_INDEX_IF_OWNER =
            ValkeyScript.of(
                    "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1])"
                            + " else return 0 end");

    // Non-cluster put(): hash, TTL and index rows in one round trip, so no torn write.
    // KEYS[1]=hash, KEYS[2..]=index rows; ARGV[1]=ttlMs, ARGV[2]=jobId, ARGV[3..]=fields.
    private static final ValkeyScript PUT_ATOMIC =
            ValkeyScript.of(
                    "redis.call('HSET', KEYS[1], unpack(ARGV, 3));"
                            + " redis.call('PEXPIRE', KEYS[1], ARGV[1]);"
                            + " for i = 2, #KEYS do"
                            + " redis.call('SET', KEYS[i], ARGV[2], 'PX', ARGV[1]) end;"
                            + " return 1");

    // Non-cluster delete(): hash read, DEL and the value-guarded index deletes in one round trip.
    // ARGV[1]=jobId, ARGV[2]=index prefix; malformed fileIds JSON must not error the script.
    private static final ValkeyScript DELETE_JOB_AND_INDEX =
            ValkeyScript.of(
                    "local ids = redis.call('HGET', KEYS[1], 'fileIds');"
                            + " redis.call('DEL', KEYS[1]);"
                            + " if not ids then return 0 end;"
                            + " local ok, decoded = pcall(cjson.decode, ids);"
                            + " if not ok or type(decoded) ~= 'table' then return 0 end;"
                            + " local n = 0;"
                            + " for i = 1, #decoded do"
                            + " if type(decoded[i]) == 'string' then"
                            + " local k = ARGV[2] .. decoded[i];"
                            + " if redis.call('GET', k) == ARGV[1] then"
                            + " n = n + redis.call('DEL', k) end end end;"
                            + " return n");

    private final ValkeyTemplate template;

    // Cluster rejects a script spanning the job key and its index keys: they hash to other slots.
    private boolean isClusterAware() {
        return template.isClusterAware();
    }

    @Override
    public void put(JobStoreEntry entry, Duration ttl) {
        String key = JOB_PREFIX + entry.jobId();
        long ttlMs = ttl.toMillis();
        // SET..PX rejects a non-positive TTL, so an already-expired entry deletes instead.
        // Reachable via stirling.jobResultExpiryMinutes=0.
        if (ttlMs <= 0) {
            if (entry.fileIds() != null) {
                for (String fileId : entry.fileIds()) {
                    // Value-guarded like delete(): never drop a row a newer job already owns.
                    template.executeScript(
                            DEL_INDEX_IF_OWNER, List.of(FILE_INDEX_PREFIX + fileId), entry.jobId());
                }
            }
            template.execute(c -> c.del(key));
            return;
        }
        Map<String, String> fields = new LinkedHashMap<>();
        fields.put("jobId", entry.jobId());
        fields.put("state", entry.state().name());
        fields.put("owningNodeId", entry.owningNodeId() == null ? "" : entry.owningNodeId());
        if (entry.createdAt() != null) {
            fields.put("createdAt", entry.createdAt().toString());
        }
        if (entry.completedAt() != null) {
            fields.put("completedAt", entry.completedAt().toString());
        }
        if (entry.error() != null) {
            fields.put("error", entry.error());
        }
        fields.put("fileIds", writeJson(entry.fileIds() == null ? List.of() : entry.fileIds()));
        fields.put(
                "resultMeta",
                writeJson(entry.resultMeta() == null ? Map.of() : entry.resultMeta()));

        List<String> indexKeys = new ArrayList<>();
        if (entry.fileIds() != null) {
            for (String fileId : entry.fileIds()) {
                indexKeys.add(FILE_INDEX_PREFIX + fileId);
            }
        }
        List<String> fieldArgs = new ArrayList<>(fields.size() * 2);
        for (Map.Entry<String, String> f : fields.entrySet()) {
            fieldArgs.add(f.getKey());
            fieldArgs.add(f.getValue());
        }
        if (!isClusterAware()) {
            List<String> keys = new ArrayList<>(1 + indexKeys.size());
            keys.add(key);
            keys.addAll(indexKeys);
            List<String> args = new ArrayList<>(2 + fieldArgs.size());
            args.add(Long.toString(ttlMs));
            args.add(entry.jobId());
            args.addAll(fieldArgs);
            template.executeScript(PUT_ATOMIC, keys, args.toArray(String[]::new));
            return;
        }
        // Cluster only: hash first, so a torn write leaves an unindexed job rather than an index
        // row pointing at a hash that does not exist.
        List<String> args = new ArrayList<>(1 + fieldArgs.size());
        args.add(Long.toString(ttlMs));
        args.addAll(fieldArgs);
        template.executeScript(HSET_WITH_TTL, List.of(key), args.toArray(String[]::new));
        for (String indexKey : indexKeys) {
            template.execute(c -> c.set(indexKey, entry.jobId(), SetArgs.Builder.px(ttlMs)));
        }
    }

    @Override
    public Optional<JobStoreEntry> get(String jobId) {
        return readEntry(JOB_PREFIX + jobId);
    }

    /**
     * Live path: /api/v1/general/jobs/cleanup and /api/v1/admin/job/cleanup?force=true, neither
     * gated by shouldRunLocalCleanup(). One script except on cluster, where a put() can interleave.
     */
    @Override
    public void delete(String jobId) {
        String jobKey = JOB_PREFIX + jobId;
        if (!isClusterAware()) {
            template.executeScript(DELETE_JOB_AND_INDEX, List.of(jobKey), jobId, FILE_INDEX_PREFIX);
            return;
        }
        String fileIdsJson = template.execute(c -> c.hget(jobKey, "fileIds"));
        template.execute(c -> c.del(jobKey));
        if (fileIdsJson == null) {
            return;
        }
        for (String fileId : readJsonList(fileIdsJson, jobKey)) {
            template.executeScript(DEL_INDEX_IF_OWNER, List.of(FILE_INDEX_PREFIX + fileId), jobId);
        }
    }

    @Override
    public boolean exists(String jobId) {
        Long exists = template.execute(c -> c.exists(JOB_PREFIX + jobId));
        return exists != null && exists > 0;
    }

    @Override
    public Optional<String> findJobIdByFileId(String fileId) {
        return Optional.ofNullable(template.execute(c -> c.get(FILE_INDEX_PREFIX + fileId)));
    }

    @Override
    public Collection<JobStoreEntry> all() {
        // SCAN, not KEYS - KEYS blocks the Valkey server for the duration of the walk. On Cluster
        // Lettuce walks every master, so this is a best-effort snapshot, not a point-in-time one.
        List<JobStoreEntry> result = new ArrayList<>();
        for (String key : template.scanKeys(JOB_PREFIX + "*", 256)) {
            readEntry(key).ifPresent(result::add);
        }
        return result;
    }

    private Optional<JobStoreEntry> readEntry(String key) {
        Map<String, String> entries = template.execute(c -> c.hgetall(key));
        if (entries == null || entries.isEmpty()) {
            return Optional.empty();
        }
        Object jobId = entries.get("jobId");
        if (jobId == null) {
            return Optional.empty();
        }
        Instant createdAt = parseInstant(entries.get("createdAt"), key, "createdAt");
        Instant completedAt = parseInstant(entries.get("completedAt"), key, "completedAt");
        List<String> fileIds = parseList(entries.get("fileIds"), key);
        Map<String, String> resultMeta = parseMap(entries.get("resultMeta"), key);
        String stateName =
                String.valueOf(
                        entries.getOrDefault("state", JobStoreEntry.JobState.PENDING.name()));
        JobStoreEntry.JobState state;
        try {
            state = JobStoreEntry.JobState.valueOf(stateName);
        } catch (IllegalArgumentException ex) {
            log.warn("Unrecognised job state '{}' in {}, defaulting to PENDING", stateName, key);
            state = JobStoreEntry.JobState.PENDING;
        }
        String owningNodeId = String.valueOf(entries.getOrDefault("owningNodeId", ""));
        String error = entries.get("error") == null ? null : entries.get("error").toString();
        return Optional.of(
                new JobStoreEntry(
                        jobId.toString(),
                        state,
                        owningNodeId,
                        createdAt,
                        completedAt,
                        error,
                        fileIds,
                        resultMeta));
    }

    private Instant parseInstant(Object v, String key, String field) {
        if (v == null) {
            return null;
        }
        try {
            return Instant.parse(v.toString());
        } catch (RuntimeException e) {
            log.warn(
                    "JobStore {} field '{}' has malformed timestamp '{}' - treating as missing",
                    key,
                    field,
                    v);
            return null;
        }
    }

    private List<String> parseList(Object v, String key) {
        if (v == null) {
            return new ArrayList<>();
        }
        return readJsonList(v.toString(), key);
    }

    private Map<String, String> parseMap(Object v, String key) {
        if (v == null) {
            return new HashMap<>();
        }
        try {
            return MAPPER.readValue(v.toString(), MAP_STRING);
        } catch (JacksonException e) {
            log.warn(
                    "JobStore {} field 'resultMeta' is not valid JSON '{}' - treating as empty",
                    key,
                    v);
            return new HashMap<>();
        }
    }

    private static String writeJson(Object value) {
        try {
            return MAPPER.writeValueAsString(value);
        } catch (JacksonException e) {
            throw new IllegalStateException("Failed to JSON-serialize JobStore field", e);
        }
    }

    private List<String> readJsonList(String json, String key) {
        try {
            List<String> parsed = MAPPER.readValue(json, LIST_STRING);
            return parsed == null ? new ArrayList<>() : parsed;
        } catch (JacksonException e) {
            log.warn(
                    "JobStore {} field 'fileIds' is not valid JSON '{}' - treating as empty",
                    key,
                    json);
            return new ArrayList<>();
        }
    }
}
