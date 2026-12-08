package stirling.software.saas.service;

import io.quarkus.arc.properties.IfBuildProperty;
import jakarta.enterprise.context.ApplicationScoped;
import java.util.Collections;
import java.util.List;

import org.apache.commons.lang3.tuple.Pair;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.model.FileInfo;
import stirling.software.proprietary.security.service.DatabaseServiceInterface;

/** Saas-profile {@link DatabaseServiceInterface}: every method is a safe no-op. */
@ApplicationScoped
@IfBuildProperty(name = "stirling.flavor", stringValue = "saas")
@Slf4j
public class NoOpDatabaseService implements DatabaseServiceInterface {

    @Override
    public void exportDatabase() {
        log.debug("[saas] exportDatabase() skipped");
    }

    @Override
    public void importDatabase() {
        log.debug("[saas] importDatabase() skipped");
    }

    @Override
    public boolean hasBackup() {
        return false;
    }

    @Override
    public List<FileInfo> getBackupList() {
        return Collections.emptyList();
    }

    @Override
    public List<Pair<FileInfo, Boolean>> deleteAllBackups() {
        return Collections.emptyList();
    }

    @Override
    public List<Pair<FileInfo, Boolean>> deleteLastBackup() {
        return Collections.emptyList();
    }

    @Override
    public String getH2Version() {
        return "N/A (managed Postgres)";
    }
}
