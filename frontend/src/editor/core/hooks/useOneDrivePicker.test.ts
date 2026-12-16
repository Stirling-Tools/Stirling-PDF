// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { AxiosError, AxiosHeaders } from "axios";
import { beforeEach, expect, it, vi } from "vitest";
import { useOneDrivePicker } from "@editor/hooks/useOneDrivePicker";
import { allowConsole } from "@editor/tests/failOnConsole";

const service = vi.hoisted(() => ({
  initialize: vi.fn().mockResolvedValue(undefined),
  pick: vi.fn(),
}));
const appConfig = vi.hoisted(() => ({
  config: {
    microsoftEnabled: true,
    microsoftClientId: "app-id",
    microsoftTenant: "organizations",
  } as Record<string, unknown>,
}));
const accounts = vi.hoisted(() => ({
  available: false,
  account: undefined as { id: number; personal: boolean } | undefined,
  connect: vi.fn(),
}));
vi.mock("@editor/hooks/useConnectedAccounts", () => ({
  useConnectedAccounts: () => ({
    available: () => accounts.available,
    connect: accounts.connect,
  }),
  ensureConnectedAccount: async (
    provider: string,
    connect: (provider: string) => Promise<string>,
  ) => {
    if (accounts.account) return { account: accounts.account };
    const outcome = await connect(provider);
    return { account: accounts.account, outcome };
  },
}));
vi.mock("@editor/contexts/AppConfigContext", () => ({
  useAppConfig: () => appConfig,
}));
vi.mock("@editor/services/oneDrivePickerService", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@editor/services/oneDrivePickerService")
  >()),
  getOneDrivePickerService: () => service,
}));

beforeEach(() => {
  service.initialize.mockClear();
  service.pick.mockReset();
  accounts.available = false;
  accounts.account = undefined;
  accounts.connect.mockReset();
});

function renderPicker() {
  const { result } = renderHook(useOneDrivePicker);
  const pick = (options?: Parameters<typeof result.current.openPicker>[0]) =>
    act(() => result.current.openPicker(options));
  return { result, pick };
}

function httpFailure(status: number) {
  return new AxiosError("failed", "ERR", undefined, undefined, {
    status,
    statusText: "Failed",
    data: {},
    headers: {},
    config: { headers: new AxiosHeaders() },
  });
}

it("prepares sign-in as soon as the server enables OneDrive", () => {
  const { result } = renderPicker();
  expect(result.current.isEnabled).toBe(true);
  expect(service.initialize).toHaveBeenCalledWith({
    clientId: "app-id",
    tenant: "organizations",
    graphUrl: "https://graph.microsoft.com/v1.0",
  });
});

it("narrows the picker to the accepted extensions", async () => {
  const file = new File(["PDF"], "Report.pdf");
  service.pick.mockResolvedValue([file]);
  const { pick } = renderPicker();

  expect(
    await pick({ multiple: false, accept: ".pdf,application/pdf,image/*" }),
  ).toEqual([file]);
  expect(service.pick).toHaveBeenCalledWith(
    expect.objectContaining({ multiple: false, extensions: [".pdf"] }),
    undefined,
  );
});

it("reports a failed pick and recovers on retry", async () => {
  allowConsole.error(/OneDrive picker error/);
  service.pick
    .mockRejectedValueOnce(new Error("AADSTS65001: consent required"))
    .mockResolvedValueOnce([]);
  const { result, pick } = renderPicker();

  expect(await pick()).toEqual([]);
  expect(result.current.error).toBe("AADSTS65001: consent required");

  act(() => result.current.clearError());
  await pick();
  expect(result.current.error).toBeNull();
  expect(result.current.isLoading).toBe(false);
});

it("explains a blocked sign-in window and stays quiet when the user closes it", async () => {
  allowConsole.error(/OneDrive picker error/);
  service.pick
    .mockRejectedValueOnce(
      Object.assign(new Error("popup_window_error: see docs"), {
        errorCode: "popup_window_error",
      }),
    )
    .mockRejectedValueOnce(
      Object.assign(new Error("user_cancelled"), {
        errorCode: "user_cancelled",
      }),
    );
  const { result, pick } = renderPicker();

  await pick();
  expect(result.current.error).toBe("provider.onedrive.errors.popupBlocked");

  act(() => result.current.clearError());
  expect(await pick()).toEqual([]);
  expect(result.current.error).toBeNull();
});

it("connects the Microsoft account on first use, then picks with it", async () => {
  accounts.available = true;
  accounts.connect.mockImplementation(async () => {
    accounts.account = { id: 4, personal: false };
    return "connected";
  });
  service.pick.mockResolvedValue([]);
  const { pick } = renderPicker();

  await pick();

  expect(accounts.connect).toHaveBeenCalledWith("microsoft");
  expect(service.pick).toHaveBeenCalledWith(expect.anything(), {
    accountId: 4,
  });
});

it("signs a personal account in through the browser instead", async () => {
  accounts.available = true;
  accounts.account = { id: 4, personal: true };
  service.pick.mockResolvedValue([]);
  const { pick } = renderPicker();

  await pick();

  expect(accounts.connect).not.toHaveBeenCalled();
  expect(service.pick).toHaveBeenCalledWith(expect.anything(), undefined);
});

it("stops quietly when the user closes the connect window", async () => {
  accounts.available = true;
  accounts.connect.mockResolvedValue("closed");
  const { result, pick } = renderPicker();

  expect(await pick()).toEqual([]);
  expect(service.pick).not.toHaveBeenCalled();
  expect(result.current.error).toBeNull();
});

it("offers to reconnect when the server refuses the account's token", async () => {
  allowConsole.error(/OneDrive picker error/);
  accounts.available = true;
  accounts.account = { id: 4, personal: false };
  service.pick.mockRejectedValue(httpFailure(409));
  const { result, pick } = renderPicker();

  await pick();

  expect(result.current.error).toBe("provider.onedrive.errors.reconnect");
  expect(result.current.reconnectNeeded).toBe(true);
  act(() => result.current.clearError());
  expect(result.current.reconnectNeeded).toBe(false);
});

it.each([
  [
    "a network error",
    new AxiosError("Network Error", "ERR_NETWORK"),
    "unreachable",
  ],
  ["a failed fetch", new TypeError("Failed to fetch"), "unreachable"],
  ["an HTTP 500", httpFailure(500), "serverError"],
])("reports %s as %s", async (_label, failure, message) => {
  allowConsole.error(/OneDrive picker error/);
  service.pick.mockRejectedValue(failure);
  const { result, pick } = renderPicker();

  await pick();

  expect(result.current.error).toBe(`provider.onedrive.errors.${message}`);
  expect(result.current.reconnectNeeded).toBe(false);
});
