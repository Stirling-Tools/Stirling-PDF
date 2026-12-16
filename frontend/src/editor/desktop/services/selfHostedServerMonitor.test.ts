import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { fetchMock } = vi.hoisted(() => ({ fetchMock: vi.fn() }));
vi.mock("@tauri-apps/plugin-http", () => ({ fetch: fetchMock }));

import { SelfHostedServerMonitor } from "@editor/services/selfHostedServerMonitor";

describe("SelfHostedServerMonitor", () => {
  let monitor: SelfHostedServerMonitor;

  beforeEach(() => {
    vi.useFakeTimers();
    fetchMock.mockReset();
    monitor = new SelfHostedServerMonitor();
  });

  afterEach(() => {
    monitor.stop();
    vi.useRealTimers();
  });

  it("drains every server response body and polls an online server every 30s", async () => {
    const responses: Response[] = [];
    fetchMock.mockImplementation(async () => {
      const response = new Response('{"status":"UP"}', { status: 200 });
      responses.push(response);
      return response;
    });

    monitor.start("https://pdf.example/");
    await vi.advanceTimersByTimeAsync(0);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(
      "https://pdf.example/api/v1/info/status",
    );
    expect(responses[0].bodyUsed).toBe(true);
    expect(monitor.getSnapshot().status).toBe("online");

    await vi.advanceTimersByTimeAsync(29_999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(responses[1].bodyUsed).toBe(true);

    monitor.stop();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("drains error bodies and retries an offline server every 15s", async () => {
    const responses: Response[] = [];
    fetchMock.mockImplementation(async () => {
      const response = new Response("unavailable", { status: 503 });
      responses.push(response);
      return response;
    });

    monitor.start("https://pdf.example");
    await vi.advanceTimersByTimeAsync(0);
    expect(monitor.getSnapshot().status).toBe("offline");
    expect(responses[0].bodyUsed).toBe(true);

    await vi.advanceTimersByTimeAsync(15_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(responses[1].bodyUsed).toBe(true);
  });

  it("coalesces checkNow into the in-flight poll", async () => {
    let resolveFetch: (response: Response) => void = () => {};
    fetchMock.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );

    monitor.start("https://pdf.example");
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const check = monitor.checkNow();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    resolveFetch(new Response("{}", { status: 200 }));
    await check;
    expect(monitor.getSnapshot().status).toBe("online");
  });
});
