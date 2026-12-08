package stirling.software.proprietary.policy.output;

import jakarta.enterprise.context.ApplicationScoped;

import stirling.software.proprietary.policy.ledger.ProcessedLedger;
import stirling.software.proprietary.policy.microsoft.DriveFile;
import stirling.software.proprietary.policy.microsoft.MicrosoftCloudDrive;
import stirling.software.proprietary.policy.microsoft.MicrosoftDriveConfig;

@ApplicationScoped
public class MicrosoftDriveOutputSink
        extends CloudDriveOutputSink<MicrosoftDriveConfig, DriveFile> {

    public MicrosoftDriveOutputSink(MicrosoftCloudDrive drive, ProcessedLedger processedLedger) {
        super(drive, processedLedger);
    }
}
