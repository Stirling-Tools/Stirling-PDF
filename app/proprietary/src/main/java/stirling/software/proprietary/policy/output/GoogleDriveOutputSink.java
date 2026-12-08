package stirling.software.proprietary.policy.output;

import jakarta.enterprise.context.ApplicationScoped;

import stirling.software.proprietary.policy.google.GoogleCloudDrive;
import stirling.software.proprietary.policy.google.GoogleDriveConfig;
import stirling.software.proprietary.policy.google.GoogleFile;
import stirling.software.proprietary.policy.ledger.ProcessedLedger;

@ApplicationScoped
public class GoogleDriveOutputSink extends CloudDriveOutputSink<GoogleDriveConfig, GoogleFile> {

    public GoogleDriveOutputSink(GoogleCloudDrive drive, ProcessedLedger processedLedger) {
        super(drive, processedLedger);
    }
}
