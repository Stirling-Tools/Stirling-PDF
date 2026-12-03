import { useCallback, useState } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  defaultParameters,
  type CertSignParameters,
} from "@editor/hooks/tools/certSign/useCertSignParameters";
import { useHardwareKeyFlow } from "@editor/hooks/tools/certSign/useHardwareKeyFlow";
import {
  MAC_TOKEN_ONLY_CAPS,
  NITRO_A,
  NITRO_B,
  tokenCerts,
  tokenOf,
} from "@editor/components/tools/certSign/signerFixtures";
import {
  getHardwareSigningCapabilities,
  listPkcs11Certificates,
  listPkcs11Tokens,
  type HardwareCertificateInfo,
  type Pkcs11TokenInfo,
} from "@editor/services/hardwareSigningService";

vi.mock("@editor/services/hardwareSigningService", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@editor/services/hardwareSigningService")
  >()),
  getHardwareSigningCapabilities: vi.fn(),
  listPkcs11Tokens: vi.fn(),
  listPkcs11Certificates: vi.fn(),
}));

/** Tokens whose IDs stay private until a PIN, so only a PIN read lists them. */
const card = (slot: number, serial?: string): Pkcs11TokenInfo =>
  tokenOf(`Card ${slot}`, [], { slot, serial });
const absent = (slot: number): Pkcs11TokenInfo => ({
  ...card(slot),
  present: false,
});

let tokens: Pkcs11TokenInfo[] = [];

function useFlow() {
  const [parameters, setParameters] = useState<CertSignParameters>({
    ...defaultParameters,
    signMode: "DEVICE",
  });
  const onParameterChange = useCallback(
    <K extends keyof CertSignParameters>(
      key: K,
      value: CertSignParameters[K],
    ) => setParameters((prev) => ({ ...prev, [key]: value })),
    [],
  );
  return useHardwareKeyFlow({ parameters, onParameterChange, disabled: false });
}

const listed = (flow: ReturnType<typeof useFlow>) =>
  flow.entries.map((e) => e.cert.alias);

async function unlockedWith(
  slot: number,
  certs: HardwareCertificateInfo[],
): Promise<ReturnType<typeof renderHook<ReturnType<typeof useFlow>, unknown>>> {
  const hook = renderHook(useFlow);
  await waitFor(() =>
    expect(hook.result.current.lockedTokens.length).toBeGreaterThan(0),
  );
  vi.mocked(listPkcs11Certificates).mockResolvedValueOnce(certs);
  act(() => hook.result.current.setPin("123456"));
  const row = hook.result.current.lockedTokens.find((t) => t.slot === slot);
  act(() => hook.result.current.unlockToken(row!.key));
  await waitFor(() => expect(listed(hook.result.current)).not.toEqual([]));
  return hook;
}

beforeEach(() => {
  localStorage.clear();
  vi.mocked(getHardwareSigningCapabilities).mockResolvedValue(
    MAC_TOKEN_ONLY_CAPS,
  );
  vi.mocked(listPkcs11Tokens).mockImplementation(async () => tokens);
  vi.mocked(listPkcs11Certificates).mockReset();
});

describe("IDs read after a PIN", () => {
  it("are dropped when their token goes while another slot stays occupied", async () => {
    tokens = [card(1, "A"), card(2, "C")];
    const { result } = await unlockedWith(1, tokenCerts("next", [NITRO_A]));
    expect(listed(result.current)).toContain(NITRO_A.alias);

    tokens = [absent(1), card(2, "C")];
    act(() => result.current.refresh());
    await waitFor(() =>
      expect(listed(result.current)).not.toContain(NITRO_A.alias),
    );
    expect(result.current.lockedTokens.map((t) => t.slot)).toEqual([2]);
  });

  it("are dropped on a fresh listing when the token reports no serial", async () => {
    tokens = [card(1)];
    const { result } = await unlockedWith(1, tokenCerts("next", [NITRO_A]));

    // Same slot, same label, no serial: possibly another card, so the read is retired.
    act(() => result.current.refresh());
    await waitFor(() =>
      expect(listed(result.current)).not.toContain(NITRO_A.alias),
    );
  });

  it("are rejected when the token changes while the PIN read is in flight", async () => {
    tokens = [card(1, "A")];
    const { result } = renderHook(useFlow);
    await waitFor(() =>
      expect(result.current.lockedTokens.length).toBeGreaterThan(0),
    );
    let reply!: (certs: HardwareCertificateInfo[]) => void;
    vi.mocked(listPkcs11Certificates).mockReturnValueOnce(
      new Promise((resolve) => {
        reply = resolve;
      }),
    );
    act(() => result.current.setPin("123456"));
    act(() => result.current.unlockToken(result.current.lockedTokens[0].key));

    tokens = [card(1, "B")];
    act(() => result.current.refresh());
    await waitFor(() =>
      expect(vi.mocked(listPkcs11Tokens).mock.calls.length).toBeGreaterThan(1),
    );
    await act(async () => {
      reply(tokenCerts("next", [NITRO_B]));
    });
    expect(listed(result.current)).not.toContain(NITRO_B.alias);
    expect(result.current.unlock.submitting).toBe(false);
  });

  it("are retired when the PIN reply lands just before a listing of another card", async () => {
    tokens = [card(1, "A")];
    const { result } = renderHook(useFlow);
    await waitFor(() =>
      expect(result.current.lockedTokens.length).toBeGreaterThan(0),
    );
    let reply!: (certs: HardwareCertificateInfo[]) => void;
    vi.mocked(listPkcs11Certificates).mockReturnValueOnce(
      new Promise((resolve) => {
        reply = resolve;
      }),
    );
    let relisted!: (tokens: Pkcs11TokenInfo[]) => void;
    vi.mocked(listPkcs11Tokens).mockReturnValueOnce(
      new Promise((resolve) => {
        relisted = resolve;
      }),
    );
    act(() => result.current.setPin("123456"));
    act(() => result.current.unlockToken(result.current.lockedTokens[0].key));
    act(() => result.current.refresh());

    // The reply is accepted first, then the listing shows another card, with no render between.
    await act(async () => {
      reply(tokenCerts("next", [NITRO_B]));
      await Promise.resolve();
      relisted([card(1, "B")]);
    });
    expect(listed(result.current)).not.toContain(NITRO_B.alias);
  });

  it("are rejected when the new listing and the PIN reply land before a render", async () => {
    tokens = [card(1, "A")];
    const { result } = renderHook(useFlow);
    await waitFor(() =>
      expect(result.current.lockedTokens.length).toBeGreaterThan(0),
    );
    let reply!: (certs: HardwareCertificateInfo[]) => void;
    vi.mocked(listPkcs11Certificates).mockReturnValueOnce(
      new Promise((resolve) => {
        reply = resolve;
      }),
    );
    let relisted!: (tokens: Pkcs11TokenInfo[]) => void;
    vi.mocked(listPkcs11Tokens).mockReturnValueOnce(
      new Promise((resolve) => {
        relisted = resolve;
      }),
    );
    act(() => result.current.setPin("123456"));
    act(() => result.current.unlockToken(result.current.lockedTokens[0].key));
    act(() => result.current.refresh());

    // Both settle in one tick: the listing's microtasks run before the reply's, with no render between.
    await act(async () => {
      relisted([card(1, "B")]);
      await Promise.resolve();
      reply(tokenCerts("next", [NITRO_B]));
    });
    expect(listed(result.current)).not.toContain(NITRO_B.alias);
    expect(result.current.unlock.submitting).toBe(false);
  });
});
