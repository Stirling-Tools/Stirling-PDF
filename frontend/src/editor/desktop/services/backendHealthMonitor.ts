import i18n from "@editor/i18n";
import { tauriBackendService } from "@editor/services/tauriBackendService";
import type { BackendHealthState } from "@editor/types/backendHealth";

type Listener = (state: BackendHealthState) => void;

const HEALTHY_POLL_INTERVAL_MS = 30_000;
/** Keep startup and recovery responsive; healthy polling dominates idle traffic. */
const UNHEALTHY_POLL_INTERVAL_MS = 5_000;

export class BackendHealthMonitor {
  private listeners = new Set<Listener>();
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private polling = false;
  private state: BackendHealthState = {
    status: tauriBackendService.getBackendStatus(),
    error: null,
    isOnline: tauriBackendService.getBackendStatus() === "healthy",
  };

  constructor() {
    // Reflect status updates from the backend service immediately
    tauriBackendService.subscribeToStatus((status) => {
      this.updateState({
        status,
        error: status === "healthy" ? null : this.state.error,
        message:
          status === "healthy"
            ? i18n.t("backendHealth.online", "Backend Online")
            : (this.state.message ??
              i18n.t("backendHealth.offline", "Backend Offline")),
      });
    });
  }

  private updateState(partial: Partial<BackendHealthState>) {
    const nextStatus = partial.status ?? this.state.status;
    const nextState = {
      ...this.state,
      ...partial,
      status: nextStatus,
      isOnline: nextStatus === "healthy",
    };

    // Only notify listeners if meaningful state changed
    const meaningfulChange =
      this.state.status !== nextState.status ||
      this.state.error !== nextState.error ||
      this.state.message !== nextState.message;

    this.state = nextState;

    if (meaningfulChange) {
      this.listeners.forEach((listener) => listener(this.state));
    }
  }

  private ensurePolling() {
    if (this.polling || this.pollTimer !== null) {
      return;
    }
    void this.pollOnce();
  }

  private stopPolling() {
    if (this.pollTimer !== null) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private scheduleNextPoll() {
    this.stopPolling();
    if (this.listeners.size === 0) {
      return;
    }
    const delayMs =
      this.state.status === "healthy"
        ? HEALTHY_POLL_INTERVAL_MS
        : UNHEALTHY_POLL_INTERVAL_MS;
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      void this.pollOnce();
    }, delayMs);
  }

  private async pollOnce(): Promise<boolean> {
    if (this.polling) {
      return this.state.status === "healthy";
    }
    this.polling = true;
    this.stopPolling();
    try {
      const healthy = await tauriBackendService.checkBackendHealth();
      if (healthy) {
        this.updateState({
          status: "healthy",
          message: i18n.t("backendHealth.online", "Backend Online"),
          error: null,
        });
      } else {
        this.updateState({
          status: "unhealthy",
          message: i18n.t("backendHealth.offline", "Backend Offline"),
          error: i18n.t("backendHealth.offline", "Backend Offline"),
        });
      }
      return healthy;
    } catch (error) {
      console.error("[BackendHealthMonitor] Health check failed:", error);
      this.updateState({
        status: "unhealthy",
        message: i18n.t("backendHealth.unavailable", "Backend is unavailable"),
        error: i18n.t("backendHealth.offline", "Backend Offline"),
      });
      return false;
    } finally {
      this.polling = false;
      this.scheduleNextPoll();
    }
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    if (this.listeners.size === 1) {
      this.ensurePolling();
    }
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) {
        this.stopPolling();
      }
    };
  }

  getSnapshot(): BackendHealthState {
    return this.state;
  }

  async checkNow(): Promise<boolean> {
    return this.pollOnce();
  }
}

export const backendHealthMonitor = new BackendHealthMonitor();
