package stirling.software.proprietary.policy.google;

import jakarta.enterprise.context.ApplicationScoped;

import stirling.software.proprietary.policy.remote.CloudDriveInputSource;

@ApplicationScoped
public class GoogleDriveInputSource extends CloudDriveInputSource<GoogleDriveConfig, GoogleFile> {

    public static final String TYPE = "googledrive";

    public GoogleDriveInputSource(GoogleCloudDrive drive) {
        super(drive);
    }
}
