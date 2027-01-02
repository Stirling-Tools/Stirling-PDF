package stirling.software.common.cluster;

/** Told about every job file, so the files of a node that is gone can still be deleted. */
public interface JobFileTracker {

    void stored(String fileId);

    void deleted(String fileId);
}
