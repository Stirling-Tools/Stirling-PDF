import { describe, expect, it } from "vitest";
import { listedKey } from "@editor/components/tools/certSign/deviceCertificates";
import {
  GOV_ID,
  toInfo,
  YUBIKEY,
} from "@editor/components/tools/certSign/signerFixtures";
import { toPickerEntries } from "@editor/hooks/tools/certSign/useHardwareKeyFlow";

describe("toPickerEntries", () => {
  it("lists an ID whose card is out as absent, still choosable", () => {
    const out = toInfo(GOV_ID, "WINDOWS_STORE", {
      withDevice: true,
      present: false,
    });
    const plugged = toInfo(YUBIKEY, "WINDOWS_STORE", { withDevice: true });
    const entries = toPickerEntries(
      [out, plugged].map((cert) => ({ cert, key: listedKey(cert) })),
      [],
    );
    const byAlias = Object.fromEntries(entries.map((e) => [e.cert.alias, e]));
    expect(byAlias[GOV_ID.alias]).toMatchObject({ usable: true, absent: true });
    expect(byAlias[YUBIKEY.alias]).toMatchObject({
      usable: true,
      absent: false,
    });
  });
});
