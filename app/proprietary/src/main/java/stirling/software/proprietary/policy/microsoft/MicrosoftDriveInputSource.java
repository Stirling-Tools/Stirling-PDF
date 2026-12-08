package stirling.software.proprietary.policy.microsoft;

import jakarta.enterprise.context.ApplicationScoped;

import stirling.software.proprietary.policy.remote.CloudDriveInputSource;

@ApplicationScoped
public class MicrosoftDriveInputSource
        extends CloudDriveInputSource<MicrosoftDriveConfig, DriveFile> {

    public MicrosoftDriveInputSource(MicrosoftCloudDrive drive) {
        super(drive);
    }
}
