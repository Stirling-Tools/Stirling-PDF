import { useCallback, useState } from "react";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  defaultParameters,
  type CertSignParameters,
} from "@editor/hooks/tools/certSign/useCertSignParameters";
import { useHardwareKeyFlow } from "@editor/hooks/tools/certSign/useHardwareKeyFlow";
import { WINDOWS_CAPS } from "@editor/components/tools/certSign/signerFixtures";
import {
  getHardwareSigningCapabilities,
  listWindowsCertificates,
  type HardwareCertificateInfo,
} from "@editor/services/hardwareSigningService";

vi.mock("@editor/services/hardwareSigningService", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@editor/services/hardwareSigningService")
  >()),
  getHardwareSigningCapabilities: vi.fn(),
  listWindowsCertificates: vi.fn(),
}));

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-12-01T00:00:00Z");
// Past setTimeout's int32 limit (about 24.8 days), so the first wait is clamped short.
const VALID_FROM = new Date(NOW.getTime() + 40 * DAY_MS);

const pending: HardwareCertificateInfo = {
  alias: "Future ID",
  source: "WINDOWS_STORE",
  subject: "CN=Future ID",
  displaySubject: "CN=Future ID",
  issuer: "CN=Future CA",
  subjectCommonName: "Future ID",
  issuerCommonName: "Future CA",
  serialNumber: "0f0f0f0f",
  keyAlgorithm: "RSA",
  notBefore: VALID_FROM.toISOString(),
  notAfter: "2030-01-01T00:00:00Z",
  expired: false,
  notYetValid: true,
  onToken: false,
  sha256: "f".repeat(64),
};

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

const usable = (flow: ReturnType<typeof useFlow>) =>
  flow.entries.find((e) => e.cert.alias === pending.alias)?.usable;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  localStorage.clear();
  vi.mocked(getHardwareSigningCapabilities).mockResolvedValue(WINDOWS_CAPS);
  vi.mocked(listWindowsCertificates).mockResolvedValue([pending]);
});

afterEach(() => {
  vi.useRealTimers();
});

it("re-renders when an ID becomes valid beyond the timer limit, with nothing else changing", async () => {
  const { result } = renderHook(useFlow);
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(usable(result.current)).toBe(false);

  // The clamped timer fires about 24.8 days in, before the ID is valid: still unusable.
  await act(() => vi.advanceTimersByTimeAsync(30 * DAY_MS));
  expect(usable(result.current)).toBe(false);

  // The re-armed timer fires at notBefore; no store read or focus change is involved.
  const listings = vi.mocked(listWindowsCertificates).mock.calls.length;
  await act(() => vi.advanceTimersByTimeAsync(11 * DAY_MS));
  expect(usable(result.current)).toBe(true);
  expect(vi.mocked(listWindowsCertificates).mock.calls.length).toBe(listings);
});
