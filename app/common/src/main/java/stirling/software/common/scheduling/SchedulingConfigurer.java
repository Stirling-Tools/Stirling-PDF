package stirling.software.common.scheduling;

/** Beans implementing this register programmatic schedules at startup. */
public interface SchedulingConfigurer {

    void configureTasks(ScheduledTaskRegistrar registrar);
}
