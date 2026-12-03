import { useCallback, useState } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import {
  defaultParameters,
  type CertSignParameters,
} from "@editor/hooks/tools/certSign/useCertSignParameters";
import { useHardwareKeyFlow } from "@editor/hooks/tools/certSign/useHardwareKeyFlow";
import {
  NITRO_A,
  OPENSC,
  PIN_OK,
  storeList,
  tokenCerts,
  WINDOWS_CAPS,
  YUBIKEY,
} from "@editor/components/tools/certSign/signerFixtures";
import { forgetCardReads } from "@editor/services/cardReadStore";
import {
  getHardwareSigningCapabilities,
  listPkcs11Certificates,
  listWindowsCertificates,
} from "@editor/services/hardwareSigningService";

vi.mock("@editor/services/hardwareSigningService", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@editor/services/hardwareSigningService")
  >()),
  getHardwareSigningCapabilities: vi.fn(),
  listWindowsCertificates: vi.fn(),
  listPkcs11Certificates: vi.fn(),
}));

let parametersSeen: CertSignParameters[] = [];

function useFlow() {
  const [parameters, setParameters] = useState<CertSignParameters>({
    ...defaultParameters,
    signMode: "DEVICE",
  });
  parametersSeen.push(parameters);
  const onParameterChange = useCallback(
    <K extends keyof CertSignParameters>(
      key: K,
      value: CertSignParameters[K],
    ) => setParameters((prev) => ({ ...prev, [key]: value })),
    [],
  );
  return useHardwareKeyFlow({ parameters, onParameterChange, disabled: false });
}

const nitro = tokenCerts([NITRO_A])[0];
const isNitro = (flow: ReturnType<typeof useFlow>) =>
  flow.entries.find((e) => e.cert.alias === nitro.alias);

async function opened() {
  const hook = renderHook(useFlow);
  await waitFor(() => expect(hook.result.current.phase).toBe("picker"));
  return hook;
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  forgetCardReads();
  parametersSeen = [];
  vi.mocked(getHardwareSigningCapabilities).mockResolvedValue(WINDOWS_CAPS);
  vi.mocked(listWindowsCertificates).mockResolvedValue(storeList());
  vi.mocked(listPkcs11Certificates).mockResolvedValue([nitro]);
});

it("lists a card's IDs first and marked, without the PIN reaching the tool's parameters", async () => {
  const { result } = await opened();
  let read;
  await act(async () => {
    read = await result.current.readCard(OPENSC.path, PIN_OK);
  });
  expect(read).toEqual({ ok: true, found: 1, added: 1 });
  expect(result.current.entries[0].cert.alias).toBe(nitro.alias);
  expect(isNitro(result.current)?.fresh).toBe(true);
  expect(parametersSeen.every((p) => p.password === "")).toBe(true);
});

it("keeps a card's IDs listed when the tool reopens, no longer marked", async () => {
  const first = await opened();
  await act(async () => {
    await first.result.current.readCard(OPENSC.path, PIN_OK);
  });
  first.unmount();

  const { result } = await opened();
  expect(isNitro(result.current)?.fresh).toBe(false);
  expect(vi.mocked(listPkcs11Certificates)).toHaveBeenCalledTimes(1);
});

it("reports a read that adds nothing new", async () => {
  vi.mocked(listPkcs11Certificates).mockResolvedValue(tokenCerts([YUBIKEY]));
  const { result } = await opened();
  let read;
  await act(async () => {
    read = await result.current.readCard(OPENSC.path, PIN_OK);
  });
  expect(read).toEqual({ ok: true, found: 1, added: 0 });
});

it("reports a rejected PIN and lists nothing", async () => {
  vi.mocked(listPkcs11Certificates).mockRejectedValue(new Error("rejected"));
  const { result } = await opened();
  let read;
  await act(async () => {
    read = await result.current.readCard(OPENSC.path, "000000");
  });
  expect(read).toEqual({ ok: false });
  expect(isNitro(result.current)).toBeUndefined();
});
