import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { type Target, assertSaml, request, save, validateTarget } from "./lib.mts";
import { checkMcp } from "./mcp.mts";

/** A missing function and a signed-in test user without a Stripe customer can both return 404. */
export function assertBillingAdmission({ status, data }: {
  status: number;
  data: {error?: string; message?: string; meterUsage?: {currentPeriodCredits: number; estimatedCost:number}};
}) {
  const usage = data?.meterUsage;
  assert.ok(
    (status === 200 && !data?.error && Number.isFinite(usage?.currentPeriodCredits) && Number.isFinite(usage?.estimatedCost)) ||
      (status === 404 && ["No Stripe customer found", "No active subscription found"].includes(data?.error ?? "")),
    "SAML-04: The admitted account could not reach billing.",
  );
}

export interface Member {id: number; supabaseId: string; role: string}
export interface EmployeeCheckpoint {originalAuthId?: string; employeeId?: number; employeeAuthId?: string}
interface Admission {
  provider: string;
  ownerAuthId: string;
  checkpoint: EmployeeCheckpoint;
  roster: Member[];
  denied: (token: string) => Promise<unknown>;
  persist?: (name: string, data: EmployeeCheckpoint) => Promise<unknown>;
}
interface HeldRequest {
  request(): {headers(): Record<string, string>};
  continue(): Promise<unknown>;
  abort(): Promise<unknown>;
}

/** Persist the pending test subject before the server can create a membership, including on retries. */
export async function releaseEmployee(route: HeldRequest, { provider, ownerAuthId, checkpoint, roster, denied, persist = save }: Admission) {
  try {
    const token = route.request().headers().authorization?.match(/^Bearer (\S+)$/)?.[1];
    assert.ok(token, "Missing company admission token.");
    const { sub } = assertSaml({ access_token: token }, provider);
    assert.ok(
      typeof sub === "string" && sub && sub !== ownerAuthId && sub !== checkpoint.originalAuthId,
      "Use a separate employee account.",
    );
    const member = roster.find((row) => row.supabaseId === sub);
    if (checkpoint.employeeAuthId || checkpoint.employeeId) {
      const expected = checkpoint.employeeAuthId ?? roster.find((row) => row.id === checkpoint.employeeId)?.supabaseId;
      assert.equal(sub, expected, "Use the employee recorded in this lab's checkpoint.");
      if (member && checkpoint.employeeId) assert.equal(member.id, checkpoint.employeeId);
    } else {
      assert.ok(!member, "Use a new test employee; the suite will not remove a pre-existing team member.");
    }
    if (member) assert.equal(member.role, "MEMBER");
    await denied(token);
    if (!checkpoint.employeeAuthId) {
      await persist("checkpoint.json", { ...checkpoint, employeeAuthId: sub });
      checkpoint.employeeAuthId = sub;
    }
    await route.continue();
  } catch (error) {
    await route.abort().catch(() => {});
    throw error;
  }
}

/** Creates one disposable avatar for real Storage RLS checks; cleanup removes only that object. */
export async function createBoundaryChecks(c: Target, fixtureToken: string, canonicalAuthId: string) {
  validateTarget(c);
  const object = `${canonicalAuthId}/company-sso-${randomUUID()}.png`;
  const storage = `${c.supabaseUrl}/storage/v1/object`;
  const limitations = new Set<string>();
  const options = (token: string) => ({ token, key: c.publishableKey });
  const actor = (token: string, expected = [200]) =>
    request(`${c.supabaseUrl}/rest/v1/rpc/company_sso_actor`, { ...options(token), body: {}, expected });
  const billing = (token: string, expected: number[]) =>
    request(`${c.supabaseUrl}/functions/v1/get-usage-billing`, { ...options(token), expected, withStatus: true });
  await request(`${storage}/profile-pictures/${object}`, {
    form: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jA9sAAAAASUVORK5CYII=",
      "base64",
    ),
    headers: { Authorization: `Bearer ${fixtureToken}`, apikey: c.publishableKey, "Content-Type": "image/png" },
  });
  return {
    limitations,
    cleanup: (token: string) =>
      request(storage + "/profile-pictures", {
        ...options(token),
        method: "DELETE",
        body: { prefixes: [object] },
      }),
    async admitted(token: string) {
      await checkMcp(c, token);
      const identity = await actor(token);
      assert.ok(
        identity.length === 1 && identity[0].auth_id === canonicalAuthId && identity[0].managed === true,
        "SAML-02/04: Data API did not resolve the original managed account.",
      );
      await request(`${storage}/authenticated/profile-pictures/${object}`, options(token));
      assertBillingAdmission(await billing(token, [200, 404]));
    },
    async denied(token: string) {
      await checkMcp(c, token, true);
      const data = await actor(token, [403]);
      assert.ok(
        data.code === "42501" && data.message === "COMPANY_SSO_REQUIRED",
        "SAML-04/06: Data API did not enforce company admission.",
      );
      const cached = await request(`${storage}/authenticated/profile-pictures/${object}`, {
        ...options(token),
        expected: [200, 400, 403],
      });
      if (typeof cached === "string") {
        const limitation =
          "SAML-06: A previously downloaded avatar remains available from the authenticated Storage CDN cache.";
        if (!limitations.has(limitation)) console.log(`LIMIT ${limitation}`);
        limitations.add(limitation);
      }
      // A fresh URL exercises RLS; CDN hits can retain previously granted access until JWT expiry.
      const file = await request(`${storage}/authenticated/profile-pictures/${object}?cacheNonce=${randomUUID()}`, {
        ...options(token),
        expected: [400, 403],
      });
      assert.ok(
        typeof file.message === "string" && file.message.includes("COMPANY_SSO_REQUIRED"),
        "SAML-04/06: Storage did not enforce company admission.",
      );
      const signed = await request(`${storage}/sign/profile-pictures/${object}`, {
        ...options(token),
        body: { expiresIn: 60 },
        expected: [400, 403],
      });
      assert.ok(signed.message?.includes("COMPANY_SSO_REQUIRED"), "SAML-04/06: Storage allowed a new signed download.");
      const usageDenied = await billing(token, [401]);
      assert.ok(usageDenied.data?.error === "Unauthorized", "SAML-04/06: Billing did not reject the company session.");
    },
  };
}
