package stirling.software.proprietary.policy.remote;

import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.io.AbstractResource;
import stirling.software.common.io.Resource;
import stirling.software.proprietary.policy.input.InputSource;
import stirling.software.proprietary.policy.input.ResolveContext;
import stirling.software.proprietary.policy.input.ResolvedInput;
import stirling.software.proprietary.policy.model.InputSpec;
import stirling.software.proprietary.policy.model.PolicyInputs;
import stirling.software.proprietary.policy.source.Source;

@Slf4j
public abstract class CloudDriveInputSource<L extends CloudLocation, F extends CloudFile>
        implements InputSource {

    private final CloudDrive<L, F> drive;

    // For CDI client proxies only
    protected CloudDriveInputSource() {
        this(null);
    }

    protected CloudDriveInputSource(CloudDrive<L, F> drive) {
        this.drive = drive;
    }

    @Override
    public String type() {
        return drive.types().iterator().next();
    }

    @Override
    public boolean supports(InputSpec spec) {
        return spec != null && drive.types().contains(spec.type());
    }

    @Override
    public void validate(InputSpec spec) {
        L location = drive.resolve(spec.type(), spec.options(), null);
        try {
            drive.checkReadable(location);
        } catch (IOException e) {
            throw new IllegalArgumentException(e.getMessage(), e);
        }
    }

    @Override
    public List<ResolvedInput> resolve(Source source, ResolveContext ctx, String policyOwner)
            throws IOException {
        return resolve(source.toInputSpec(), ctx, policyOwner);
    }

    @Override
    public List<ResolvedInput> resolve(InputSpec spec, ResolveContext ctx) throws IOException {
        return resolve(spec, ctx, null);
    }

    private List<ResolvedInput> resolve(InputSpec spec, ResolveContext ctx, String owner)
            throws IOException {
        L location = drive.resolve(spec.type(), spec.options(), owner);
        List<F> files = drive.list(location);
        if (files.size() >= CloudDrive.MAX_FILES) {
            log.warn(
                    "{} listing of {} hit the {}-file cap; the rest are picked up later",
                    drive.label(),
                    location.location(),
                    CloudDrive.MAX_FILES);
        }
        if (location.snapshot()) {
            return files.stream()
                    .map(
                            file ->
                                    ResolvedInput.of(
                                            PolicyInputs.of(List.of(resource(location, file)))))
                    .toList();
        }
        ctx.reportPresent(files.stream().map(CloudFile::identity).toList());
        boolean track = !"consume".equals(String.valueOf(spec.options().get("mode")).trim());
        List<ResolvedInput> work = new ArrayList<>();
        for (F file : files) {
            String gate = file.version();
            if (!ctx.claim(file.identity(), gate, null)) {
                continue;
            }
            work.add(
                    ResolvedInput.forFile(
                            PolicyInputs.of(List.of(resource(location, file))),
                            file.identity(),
                            success -> complete(ctx, location, file, gate, success, track)));
        }
        return work;
    }

    private void complete(
            ResolveContext ctx,
            L location,
            F file,
            String claimGate,
            boolean success,
            boolean track) {
        ctx.settle(file.identity(), claimGate, null, success);
        if (!success || track) {
            return;
        }
        try {
            Optional<F> current = drive.stat(location, file);
            if (current.isEmpty()
                    || !current.get().version().equals(claimGate)
                    || !ctx.allSettledDone(file.identity())) {
                return;
            }
            if (!drive.remove(location, current.get())) {
                log.debug("{} changed before it could be consumed; keeping it", file.identity());
            }
        } catch (IOException e) {
            log.warn("Could not remove consumed file {}: {}", file.identity(), e.getMessage());
        }
    }

    private Resource resource(L location, F file) {
        return new CloudFileResource<>(drive, location, file);
    }

    private static final class CloudFileResource<L extends CloudLocation, F extends CloudFile>
            extends AbstractResource {

        private final CloudDrive<L, F> drive;
        private final L location;
        private final F file;

        CloudFileResource(CloudDrive<L, F> drive, L location, F file) {
            this.drive = drive;
            this.location = location;
            this.file = file;
        }

        @Override
        public InputStream getInputStream() throws IOException {
            return drive.open(location, file);
        }

        @Override
        public boolean exists() {
            return true;
        }

        @Override
        public long contentLength() {
            return file.size();
        }

        @Override
        public String getFilename() {
            return file.name();
        }

        @Override
        public String getDescription() {
            return drive.label() + " file " + file.identity();
        }
    }
}
