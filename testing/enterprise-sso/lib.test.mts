import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, rmdir } from "node:fs/promises";
import { createServer } from "node:http";
import { once } from "node:events";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { assertBillingAdmission, releaseEmployee } from "./boundaries.mts";
import { assertSaml, request, spMetadata, validateTarget, writeAtomic } from "./lib.mts";

const target = {
  disposable: true,
  projectRef: "abcdefghijklmnopqrst",
  supabaseUrl: "https://abcdefghijklmnopqrst.supabase.co",
  publishableKey: "sb_publishable_test",
  appUrl: "http://localhost:5173",
  apiUrl: "http://localhost:8080",
  expectedTeamId: 7,
  idp: "keycloak" as const,
  leader: { email: "test@example.com", password: "example-only" },
};
const token = (payload: unknown) => `header.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.signature`;

test("targeting requires an explicit disposable project, exact host and team", () => {
  validateTarget(target);
  for (const change of [
    { disposable: false },
    { supabaseUrl: "https://another-project.supabase.co" },
    { apiUrl: "http://public.example.com" },
    { expectedTeamId: 0 },
    { publishableKey: "sb_secret_example" },
    { publishableKey: token({ role: "service_role" }) },
  ])
    assert.throws(() => validateTarget({ ...target, ...change }));
});

test("SP discovery accepts namespace prefixes and rejects wrong ACS or a missing certificate", () => {
  const authUrl = `${target.supabaseUrl}/auth/v1`;
  const xml = `<md:EntityDescriptor entityID="${authUrl}/sso/saml/metadata"><ds:X509Certificate>YWJj\nZA==</ds:X509Certificate><md:AssertionConsumerService Binding="post" Location="${authUrl}/sso/saml/acs" /></md:EntityDescriptor>`;
  assert.equal(spMetadata(xml, authUrl).certificate, "YWJjZA==");
  const hostedXml = xml
    .replaceAll("ds:X509Certificate", "X509Certificate")
    .replace("<X509Certificate>", '<X509Certificate xmlns="http://www.w3.org/2000/09/xmldsig#">');
  assert.equal(spMetadata(hostedXml, authUrl).certificate, "YWJjZA==");
  assert.throws(() => spMetadata(xml.replace("/sso/saml/acs", "/saml/acs"), authUrl));
  assert.throws(() => spMetadata(xml.replace("X509Certificate>", "Other>"), authUrl));
});

test("SAML evidence requires the exact provider even when MFA is first", () => {
  const jwt = {
    role: "authenticated",
    session_id: "session",
    amr: [{ method: "totp" }, { method: "sso/saml", provider: "company", timestamp: 123 }],
  };
  assertSaml({ access_token: token(jwt) }, "company");
  assert.throws(() => assertSaml({ access_token: token(jwt) }, "other-company"));
  assert.throws(() => assertSaml({ access_token: token({ ...jwt, amr: [{ method: "password" }] }) }, "company"));
});

test("interrupted writes preserve the previous checkpoint without leaving a partial file", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "sso-"));
  const file = path.join(dir, "checkpoint.json");
  t.after(async () => {
    await rm(file, { force: true });
    await rmdir(dir);
  });
  async function* interrupted() {
    yield "partial";
    throw new Error("interrupted");
  }
  await assert.rejects(writeAtomic(file, interrupted()), /interrupted/);
  assert.deepEqual(await readdir(dir), []);
  await writeAtomic(file, "saved");
  await assert.rejects(writeAtomic(file, interrupted()), /interrupted/);
  assert.equal(await readFile(file, "utf8"), "saved");
  assert.deepEqual(await readdir(dir), ["checkpoint.json"]);
});

test("billing requires usage on 200 or an explicit Stripe outcome on 404", () => {
  const usage = { meterUsage: { currentPeriodCredits: 0, estimatedCost: 0 } };
  const missing = { error: "No Stripe customer found" };
  assertBillingAdmission({ status: 200, data: usage });
  assertBillingAdmission({ status: 404, data: missing });
  assert.throws(() => assertBillingAdmission({ status: 404, data: usage }));
  assert.throws(() => assertBillingAdmission({ status: 404, data: { message: "Not found" } }));
  assert.throws(() => assertBillingAdmission({ status: 200, data: missing }));
});

test("employee admission checks identity and denial before forwarding, including after interruption", async () => {
  const events: string[] = [];
  const jwt = token({
    role: "authenticated", session_id: "fresh", sub: "employee",
    amr: [{ method: "sso/saml", provider: "company", timestamp: 123 }],
  });
  const route = {
    request: () => ({ headers: () => ({ authorization: `Bearer ${jwt}` }) }),
    continue: async () => events.push("forward"),
    abort: async () => events.push("abort"),
  };
  const roster = [{ id: 7, role: "MEMBER", supabaseId: "employee" }];
  const options = {
    provider: "company", ownerAuthId: "owner", checkpoint: {}, roster: [],
    denied: async () => events.push("denied"),
    persist: async (_: string, checkpoint: {employeeAuthId?:string}) => events.push(checkpoint.employeeAuthId ?? ""),
  };
  const fail = async () => { throw new Error("blocked"); };
  await assert.rejects(releaseEmployee(route, { ...options, denied: fail }), /blocked/);
  await assert.rejects(releaseEmployee(route, { ...options, persist: fail }), /blocked/);
  await assert.rejects(releaseEmployee(route, { ...options, roster }), /pre-existing/);
  await assert.rejects(releaseEmployee(route, { ...options, checkpoint: { employeeAuthId: "other" } }), /recorded/);
  assert.deepEqual(events.splice(0), ["abort", "denied", "abort", "abort", "abort"]);

  await releaseEmployee(route, options);
  assert.deepEqual(events.splice(0), ["denied", "employee", "forward"]);
  await releaseEmployee(route, { ...options, roster });
  assert.deepEqual(events, ["denied", "forward"]);
});

test("HTTP helper sends forms correctly and never follows credential-bearing redirects", async (t) => {
  let hits = 0;
  let received;
  const server = createServer(async (req, res) => {
    hits++;
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    received = Buffer.concat(chunks).toString();
    if (req.url === "/redirect") {
      res.writeHead(302, { Location: "/other" });
      res.end();
    } else if (req.url === "/deny") {
      res.writeHead(403);
      res.end("sensitive-response-never-log");
    } else {
      res.setHeader("Content-Type", "application/json");
      res.end("{}");
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  await request(base, { form: new URLSearchParams({ grant_type: "password", password: "a+b&c" }) });
  assert.equal(new URLSearchParams(received).get("password"), "a+b&c");
  assert.deepEqual(await request(base, { withStatus: true }), { status: 200, data: {} });
  const before = hits;
  await assert.rejects(request(`${base}/redirect`, { token: "example" }));
  assert.equal(hits, before + 1);
  await assert.rejects(request(`${base}/deny`), (error: Error) => !error.message.includes("sensitive-response"));
});
