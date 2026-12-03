import { describe, expect, it } from "vitest";
import { hardwareErrorCode } from "@editor/services/hardwareSigningService";

const rejection = (data: unknown) => ({ response: { data } });

describe("hardwareErrorCode", () => {
  it.each([
    "PIN_INCORRECT",
    "PIN_COUNT_LOW",
    "PIN_FINAL_TRY",
    "PIN_LOCKED",
    "TOKEN_ABSENT",
  ] as const)("reads %s from the backend's code", async (code) => {
    await expect(
      hardwareErrorCode(rejection({ code, detail: "anything" })),
    ).resolves.toBe(code);
  });

  it("ignores a message that mentions the PIN when no code comes with it", async () => {
    await expect(
      hardwareErrorCode(
        rejection({ detail: "The token rejected the PIN. Check it." }),
      ),
    ).resolves.toBe("UNKNOWN");
  });

  it("treats a code it does not know as unknown", async () => {
    await expect(
      hardwareErrorCode(rejection({ code: "PIN_EXPIRED" })),
    ).resolves.toBe("UNKNOWN");
  });
});
