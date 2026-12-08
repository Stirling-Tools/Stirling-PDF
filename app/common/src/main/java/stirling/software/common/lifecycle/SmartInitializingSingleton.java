package stirling.software.common.lifecycle;

/** Called once at startup, after all beans exist and before lifecycle beans start. */
public interface SmartInitializingSingleton {

    void afterSingletonsInstantiated();
}
