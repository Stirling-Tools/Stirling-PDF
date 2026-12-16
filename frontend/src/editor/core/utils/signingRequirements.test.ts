// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_OPTIONS,
  loadSigningRequirements,
  requirementsFor,
  type SigningRequirements,
} from "@editor/utils/signingRequirements";

const box = { pageIndex: 0, x: 0.1, y: 0.1, width: 0.2, height: 0.1 };

describe("signingRequirements", () => {
  beforeEach(() => localStorage.clear());

  it("reads the earlier one-level format as one recipient for everyone", () => {
    localStorage.setItem(
      "stirling:sign:requirements-mock",
      JSON.stringify({
        "a.pdf": {
          level: "certificate",
          boxes: [{ id: "b1", kind: "initials", ...box }],
        },
      }),
    );
    const mine = requirementsFor(loadSigningRequirements("a.pdf"), {
      userId: 5,
    });
    expect(mine.level).toBe("certificate");
    expect(mine.boxes).toEqual([
      expect.objectContaining({ id: "b1", kind: "initials" }),
    ]);
  });

  it("gives each recipient only their own boxes and role", () => {
    const requirements: SigningRequirements = {
      ordered: true,
      recipients: [
        {
          key: "user:1",
          label: "Ann",
          userId: 1,
          role: "signer",
          level: "drawn",
          color: "red",
        },
        {
          key: "user:2",
          label: "Bo",
          userId: 2,
          role: "approver",
          level: "both",
          color: "blue",
        },
      ],
      fields: [
        { id: "s", recipientKey: "user:1", kind: "signature", ...box },
        { id: "d", recipientKey: "user:1", kind: "date", ...box },
      ],
      options: DEFAULT_OPTIONS,
    };
    const ann = requirementsFor(requirements, { userId: 1 });
    expect(ann.boxes?.map((b) => b.id)).toEqual(["s"]);
    expect(ann.autoFields.map((b) => b.id)).toEqual(["d"]);
    const bo = requirementsFor(requirements, { userId: 2 });
    expect(bo.role).toBe("approver");
    expect(bo.boxes).toBeNull();
  });
});
