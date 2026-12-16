import { fetch } from "@tauri-apps/plugin-http";

export interface SelfHostedServerState {
  status: "idle" | "checking" | "online" | "offline";
  isOnline: boolean;
  serverUrl: string | null;
}

type Listener = (state: SelfHostedServerState) => void;

const ONLINE_POLL_INTERVAL_MS = 30_000;
const OFFLINE_POLL_INTERVAL_MS = 15_000;
const REQUEST_TIMEOUT_MS = 8_000;

/**
 * Singleton service that independently monitors the health of the self-hosted
 * Stirling-PDF server. Used in self-hosted connection mode to detect when the
 * remote server goes offline so that the operation router can fall back to the
 * local bundled backend for supported tools.
 *
 * This is separate from tauriBackendService / backendHealthMonitor so that the
 * local-backend health indicator (BackendHealthIndicator) and the self-hosted
 * server status can be tracked independently.
 */
export class SelfHostedServerMonitor {
  private static instance: SelfHostedServerMonitor;

  private state: SelfHostedServerState = {
    status: "idle",
    isOnline: false,
    serverUrl: null,
  };

  private listeners = new Set<Listener>();
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private active = false;
  private generation = 0;
  private inFlight: Promise<void> | null = null;
  private inFlightUrl: string | null = null;

  static getInstance(): SelfHostedServerMonitor {
    if (!SelfHostedServerMonitor.instance) {
      SelfHostedServerMonitor.instance = new SelfHostedServerMonitor();
    }
    return SelfHostedServerMonitor.instance;
  }

  /**
   * Start polling the given server URL for health.
   * Safe to call multiple times; only starts one polling loop at a time.
   * Call stop() before calling start() again with a different URL.
   */
  start(serverUrl: string): void {
    if (this.active && this.state.serverUrl === serverUrl) {
      // Already polling this URL
      return;
    }

    this.stop();
    this.active = true;
    this.updateState({ serverUrl, status: "checking", isOnline: false });
    void this.runPoll(serverUrl, this.generation);
  }

  /** Stop polling. */
  stop(): void {
    this.active = false;
    this.generation++;
    this.clearPollTimer();
    this.inFlight = null;
    this.inFlightUrl = null;
    this.updateState({ status: "idle", isOnline: false, serverUrl: null });
  }

  get isOnline(): boolean {
    return this.state.isOnline;
  }

  getSnapshot(): SelfHostedServerState {
    return this.state;
  }

  /** Subscribe to state changes. Returns an unsubscribe function. */
  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    // Emit current state immediately so subscribers are always initialised
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Trigger an immediate health check outside of the scheduled interval. */
  async checkNow(): Promise<void> {
    if (this.state.serverUrl) {
      await this.runPoll(this.state.serverUrl, this.generation);
    }
  }

  private clearPollTimer(): void {
    if (this.pollTimer !== null) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private scheduleNextPoll(serverUrl: string, generation: number): void {
    if (!this.active || generation !== this.generation) {
      return;
    }
    this.clearPollTimer();
    const delayMs =
      this.state.status === "online"
        ? ONLINE_POLL_INTERVAL_MS
        : OFFLINE_POLL_INTERVAL_MS;
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      void this.runPoll(serverUrl, generation);
    }, delayMs);
  }

  private runPoll(serverUrl: string, generation: number): Promise<void> {
    if (
      this.inFlight &&
      this.inFlightUrl === serverUrl &&
      generation === this.generation
    ) {
      return this.inFlight;
    }
    const poll = this.pollOnce(serverUrl, generation).finally(() => {
      if (generation === this.generation && this.inFlightUrl === serverUrl) {
        this.inFlight = null;
        this.inFlightUrl = null;
      }
    });
    this.inFlight = poll;
    this.inFlightUrl = serverUrl;
    return poll;
  }

  private async pollOnce(serverUrl: string, generation: number): Promise<void> {
    const healthUrl = `${serverUrl.replace(/\/$/, "")}/api/v1/info/status`;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const response = await fetch(healthUrl, {
        method: "GET",
        connectTimeout: REQUEST_TIMEOUT_MS,
        signal: controller.signal,
      });
      // 401/403 means the server is running but requires authentication — treat as online
      const online =
        response.ok || response.status === 401 || response.status === 403;
      // plugin-http holds the Rust response resource and its socket until the
      // body is consumed or cancelled; an unread response leaks one per poll.
      await response.text().catch(() => {});
      if (generation === this.generation) {
        this.updateState({
          status: online ? "online" : "offline",
          isOnline: online,
        });
      }
    } catch {
      if (generation === this.generation) {
        this.updateState({ status: "offline", isOnline: false });
      }
    } finally {
      clearTimeout(timeoutId);
      this.scheduleNextPoll(serverUrl, generation);
    }
  }

  private updateState(partial: Partial<SelfHostedServerState>): void {
    const next = { ...this.state, ...partial };

    const changed =
      next.status !== this.state.status ||
      next.isOnline !== this.state.isOnline ||
      next.serverUrl !== this.state.serverUrl;

    this.state = next;

    if (changed) {
      this.listeners.forEach((listener) => listener(this.state));
    }
  }
}

export const selfHostedServerMonitor = SelfHostedServerMonitor.getInstance();
