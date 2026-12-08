package stirling.software.common.scheduling;

import java.util.ArrayList;
import java.util.List;

/** Collects tasks from {@link SchedulingConfigurer}s. */
public class ScheduledTaskRegistrar {

    private final List<FixedDelayTask> fixedDelayTasks = new ArrayList<>();

    public void addFixedDelayTask(FixedDelayTask task) {
        fixedDelayTasks.add(task);
    }

    public List<FixedDelayTask> getFixedDelayTaskList() {
        return fixedDelayTasks;
    }
}
