import { describe, expect, it, vi } from "vitest";
import { CanceledError } from "axios";
import { alert } from "@editor/components/toast";
import { handleHttpError } from "@editor/services/httpErrorHandler";

vi.mock("@editor/components/toast", () => ({ alert: vi.fn() }));

describe("handleHttpError", () => {
  it("shows nothing for a request the caller aborted", async () => {
    await expect(handleHttpError(new CanceledError())).resolves.toBe(false);
    expect(alert).not.toHaveBeenCalled();
  });

  it("shows nothing for an aborted request a client reports as a network error", async () => {
    const cancel = new AbortController();
    cancel.abort();
    const error = Object.assign(new Error("Request cancelled"), {
      isAxiosError: true,
      code: "ERR_NETWORK",
      config: { signal: cancel.signal },
    });
    await expect(handleHttpError(error)).resolves.toBe(false);
    expect(alert).not.toHaveBeenCalled();
  });
});
