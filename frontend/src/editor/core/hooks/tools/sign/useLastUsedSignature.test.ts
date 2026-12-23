// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { useLastUsedSignature } from "@editor/hooks/tools/sign/useLastUsedSignature";

it("shares the last used signature between tools and keeps it on this device", () => {
  const sign = renderHook(() => useLastUsedSignature());
  const certSign = renderHook(() => useLastUsedSignature());
  act(() => sign.result.current.markUsed("abc"));
  expect(certSign.result.current.lastUsedId).toBe("abc");
  expect(
    window.localStorage.getItem("stirling:sign:last-used-signature-id"),
  ).toBe("abc");
});
