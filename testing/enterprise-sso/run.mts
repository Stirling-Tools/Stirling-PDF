import type { Browser, BrowserContextOptions, Route } from "@playwright/test";
import type { RequestOptions } from "./lib.mts";
import type { EmployeeCheckpoint, Member } from "./boundaries.mts";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { createBoundaryChecks, releaseEmployee } from "./boundaries.mts";
import {
  assertSaml,
  browserTools,
  claims,
  config,
  idpUrl,
  request,
  save,
  spMetadata,
  stateDir,
  validateTarget,
} from "./lib.mts";

const mode = process.argv[2];
let step = "configuration";
interface Checkpoint extends EmployeeCheckpoint {
  projectRef: string;
  teamId: number;
  originalAuthId: string;
  ownerId: number;
  connectionId?: string;
}
interface Session { access_token:string; refresh_token:string; user:{id:string} }
let browser: Browser | undefined;
const passed: string[] = [];

function pass(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

async function main() {
  assert.ok(["doctor", "run"].includes(mode), "Usage: node testing/enterprise-sso/run.mts doctor|run [--headed]");
  const c = await config();
  validateTarget(c);
  const authUrl = `${c.supabaseUrl}/auth/v1`;
  const api = (route: string, token: string, body?: unknown, options: RequestOptions = {}) =>
    request(`${c.apiUrl.replace(/\/$/, "")}/api/v1/${route}`, { token, body, ...options });
  const auth = (route: string, body: unknown): Promise<Session> => request(`${authUrl}/${route}`, { key: c.publishableKey, body });
  const members = (token: string): Promise<Member[]> => api(`team/${c.expectedTeamId}/members`, token);
  const me = async (token: string) => (await api("auth/me", token)).user;
  const required = async (token: string) => {
    const denied = await api("auth/me", token, undefined, { expected: [403] });
    assert.equal(denied.code, "COMPANY_SSO_REQUIRED");
  };

  step = "Supabase SAML metadata and ordinary leader sign-in";
  const sp = spMetadata(await request(`${authUrl}/sso/saml/metadata`, { key: c.publishableKey }), authUrl);
  const original = await auth("token?grant_type=password", c.leader);
  assert.equal(claims(original.access_token).iss, authUrl);
  let settings = await api("company-sso/settings", original.access_token);
  assert.equal(settings.entityId, sp.entityId, "Stirling Entity ID differs from live Supabase metadata.");
  assert.equal(settings.acsUrl, sp.acsUrl, "Stirling ACS differs from live Supabase metadata.");
  assert.equal(settings.available, true, "Enable company SSO on the test backend.");
  assert.equal(settings.eligible, true, "Start an Enterprise trial for the disposable team.");
  pass("Live Supabase metadata agrees with Stirling; SSO and Enterprise access are enabled");

  let checkpoint: Checkpoint;
  if (settings.active) {
    checkpoint = JSON.parse(await readFile(path.join(stateDir, "checkpoint.json"), "utf8"));
    assert.equal(checkpoint.projectRef, c.projectRef);
    assert.equal(checkpoint.teamId, c.expectedTeamId);
    assert.equal(checkpoint.originalAuthId, original.user.id);
    assert.equal(checkpoint.connectionId, settings.connectionId, "Refusing an active connection not created by this lab.");
  } else {
    const owner = await me(original.access_token);
    assert.equal(owner.team?.id, c.expectedTeamId, "The signed-in leader is not in the configured test team.");
    const member = (await members(original.access_token)).find((row) => row.id === owner.id);
    assert.equal(member?.role, "LEADER");
    assert.equal(member?.supabaseId, original.user.id);
    checkpoint = { projectRef: c.projectRef, teamId: c.expectedTeamId, originalAuthId: original.user.id, ownerId: owner.id };
  }
  const metadataXml = await readFile(path.join(stateDir, "idp.xml"), "utf8");
  assert.ok(metadataXml.includes("EntityDescriptor"), "Run configure to prepare IdP metadata.");
  pass("Test leader and disposable team identified");
  if (mode === "doctor") {
    console.log(
      "Preflight passed. The run command saves and activates SSO for this team, then adds/removes/rejoins the lab employee.",
    );
    return;
  }

  let ownerBoundaries: Awaited<ReturnType<typeof createBoundaryChecks>>;
  if (!settings.active) {
    step = "SAML-02/04: original owner avatar fixture";
    ownerBoundaries = await createBoundaryChecks(c, original.access_token, checkpoint.originalAuthId);
  }

  step = "browser startup";
  const { chromium, expect: browserExpect } = browserTools();
  const expect = browserExpect.configure({ timeout: 120_000 });
  browser = await chromium.launch({ headless: c.idp !== "entra" && !process.argv.includes("--headed") });

  /** A new browser context forces a fresh SAML ceremony; no auth responses or API calls are mocked. */
  async function companyLogin(username: "owner" | "employee", connect = false): Promise<{session: Session; provider: string}> {
    const settingsUrl = new URL(`${c.appUrl.replace(/\/$/, "")}/settings/identity`);
    const contextOptions: BrowserContextOptions = { locale: "en-US" };
    if (connect) {
      contextOptions.storageState = {
        cookies: [],
        origins: [
          {
            origin: new URL(c.appUrl).origin,
            localStorage: [
              { name: `sb-${c.projectRef}-auth-token`, value: JSON.stringify(original) },
              { name: "stirling.runLocationChosen.v1", value: "true" },
            ],
          },
        ],
      };
    }
    assert.ok(browser);
    const context = await browser.newContext(contextOptions);
    await context.addCookies([
      {
        name: "cc_cookie",
        value: JSON.stringify({ categories: ["necessary"], revision: 0, data: null, rfc_cookie: false }),
        url: c.appUrl,
      },
    ]);
    const page = await context.newPage();
    page.setDefaultTimeout(120_000);
    try {
      if (connect) {
        step = "SAML-01: leader settings and metadata upload";
        await page.goto(settingsUrl.href);
        await expect(page.getByRole("heading", { name: "Single Sign On", level: 1, exact: true })).toBeVisible();
        await expect(page.getByLabel("Identifier (Entity ID)", { exact: true })).toHaveValue(sp.entityId);
        await expect(page.getByLabel("Reply URL (ACS)", { exact: true })).toHaveValue(sp.acsUrl);
        const chooseFile = page.waitForEvent("filechooser");
        if (settings.connectionId) await page.getByRole("button", { name: "Replace XML", exact: true }).click();
        else await page.getByLabel("Federation Metadata XML", { exact: true }).click();
        await (await chooseFile).setFiles(path.join(stateDir, "idp.xml"));
        const saveResponse = page.waitForResponse(
          (response) => response.url().endsWith("/api/v1/company-sso/settings") && response.request().method() === "POST",
        );
        await page.getByRole("button", { name: "Save SAML connection", exact: true }).click();
        assert.equal((await saveResponse).status(), 200, "SAML-01: Saving metadata from settings failed.");
        settings = await api("company-sso/settings", original.access_token);
        assert.ok(settings.providerEntityId, "SAML-01: Saved provider issuer missing.");
        await expect(page.getByText(settings.providerEntityId, { exact: true })).toBeVisible();
        await expect(page.getByRole("button", { name: "Replace XML", exact: true })).toBeVisible();
        checkpoint.connectionId = settings.connectionId;
        await save("checkpoint.json", checkpoint);
        await expect(page.getByRole("button", { name: "Enable company SSO", exact: true })).toBeDisabled();
      } else {
        step = `SAML-03: ${username} opens company sign-in`;
        await page.goto(`${c.appUrl.replace(/\/$/, "")}/company-sso?connection=${settings.connectionId}`);
      }
      step = `SAML-03: ${username} starts company sign-in`;
      const held = Promise.withResolvers<Route>();
      const roster = username === "employee" ? await members(owner.session.access_token) : null;
      if (username === "employee") {
        assert.ok(Array.isArray(roster), "Cannot verify the employee without the team roster.");
        await page.route("**/api/v1/company-sso/complete", (route) => {
          if (route.request().method() !== "POST") return route.continue();
          held.resolve(route);
        });
      }
      const startResponse = page.waitForResponse(
        (response) => response.url().endsWith("/api/v1/company-sso/start") && response.request().method() === "POST",
      );
      await page.getByRole("button", { name: connect ? "Test connection" : "Continue with company SSO", exact: true }).click();
      const started = await startResponse;
      assert.equal(started.status(), 200, "The company sign-in attempt was rejected.");
      const start = await started.json();
      const timeout = c.idp === "entra" ? 300_000 : 120_000;
      const loaded = () => page.waitForResponse(
        (response) => response.url().endsWith("/api/v1/team/my") && response.request().method() === "GET",
        { timeout },
      );
      let teamResponse = connect ? null : loaded();
      step = `SAML-08: ${username} authenticates with ${c.idp}`;
      if (c.idp === "keycloak") {
        await page.waitForURL((url) => url.origin === idpUrl);
        await page.locator("#username").fill(username);
        await page.locator("#password").fill(c.keycloak.userPassword);
        await page.locator("#kc-login").click();
      } else {
        console.log(`Complete Entra sign-in in the opened browser as the ${username} test user (including MFA).`);
      }
      let session;
      if (connect) {
        step = "SAML-01/02: return directly to Settings after the leader test";
        await expect(page.getByText(/^Work account verified/)).toBeVisible({ timeout });
        const tested = await api("company-sso/settings", original.access_token);
        assert.ok(tested.tested && !tested.active && tested.connectedUserCount === 0);
        assert.equal(new URL(page.url()).pathname, settingsUrl.pathname);
        session = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "null"), `sb-${c.projectRef}-auth-token`);
        assert.equal(session.user.id, checkpoint.originalAuthId);
        assert.equal(await page.evaluate(() => sessionStorage.getItem("company-sso-session")), null);
        pass("SAML-01: Testing preserves the ordinary session and creates no account link");
        teamResponse = loaded();
        await page.reload();
      }
      step = `SAML-03: ${username} enters the application with the admitted session`;
      assert.ok(teamResponse);
      if (username === "employee") {
        assert.ok(roster);
        const route = await Promise.race([held.promise, teamResponse.then(() => null)]);
        assert.ok(route, "SAML-04: missing pre-admission check");
        await releaseEmployee(route, {
          provider: start.providerId,
          ownerAuthId: owner.session.user.id,
          checkpoint,
          roster,
          denied: (token) => Promise.all([required(token), ownerBoundaries.denied(token)]),
        });
      }
      const loadedTeams = await teamResponse;
      if (!connect) {
        session = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "null"), `sb-${c.projectRef}-auth-token`);
        assertSaml(session, start.providerId);
      }
      assert.equal(loadedTeams.status(), 200, "SAML-03: The application could not load the admitted user's teams.");
      const currentTeam = (await loadedTeams.json()).find((team: {current: boolean}) => team.current);
      assert.equal(currentTeam?.teamId, c.expectedTeamId, "SAML-03: The application opened a different team.");
      assert.equal(currentTeam.isLeader, username === "owner", "SAML-02/03: The application has the wrong team role.");
      await expect(page.getByRole("heading", { name: "Your account is connected", exact: true })).not.toBeVisible();
      if (connect) {
        step = "SAML-01: enable optional SSO";
        const activate = page.getByRole("button", { name: "Enable company SSO", exact: true });
        await expect(page.getByText("Team leader verified", { exact: true })).toBeVisible();
        await expect(activate).toBeDisabled();
        await page.getByText(/will manage SSO for my Stirling account/).click();
        await expect(activate).toBeEnabled();
        const activationResponse = page.waitForResponse(
          (response) => response.url().endsWith("/api/v1/company-sso/activate") && response.request().method() === "POST",
        );
        await activate.click();
        assert.equal((await activationResponse).status(), 200, "SAML-01: Activation from settings failed.");
        await expect(page.getByLabel("Company sign-in link", { exact: true })).toHaveValue(
          `${c.appUrl.replace(/\/$/, "")}/company-sso?connection=${settings.connectionId}`,
        );
        await expect(page.getByRole("switch", { name: "Require company SSO", exact: true })).toBeDisabled();
        settings = await api("company-sso/settings", original.access_token);
        assert.ok(settings.active && !settings.required && settings.connectedUserCount === 1);
        assert.equal((await me(original.access_token)).id, checkpoint.ownerId);
        await ownerBoundaries.admitted(original.access_token);
        pass("SAML-01: Enabling links the tested leader and keeps ordinary sign-in available");
      } else if (username === "owner" && !settings.required) {
        step = "SAML-04: require SSO after the leader has signed in through the live connection";
        await page.goto(settingsUrl.href);
        const enforce = page.getByRole("switch", { name: "Require company SSO", exact: true });
        for (const mustRequire of [true, false, true]) {
          await expect(enforce).toBeEnabled();
          await enforce.press("Space");
          await page.getByRole("button", { name: mustRequire ? "Require company SSO" : "Make SSO optional", exact: true }).click();
          await expect(enforce).toBeChecked({ checked: mustRequire });
          if (mustRequire) await required(original.access_token);
          else assert.equal((await me(original.access_token)).id, checkpoint.ownerId);
        }
        pass("SAML-04: The SSO leader can confirm either policy without losing the original account");
      }
      return { session, provider: start.providerId };
    } finally {
      await context.close();
    }
  }

  step = "owner conversion through the real SAML browser flow";
  if (!settings.active) await companyLogin("owner", true);
  const owner = await companyLogin("owner");
  const ownerMe = await me(owner.session.access_token);
  assert.equal(ownerMe.id, checkpoint.ownerId);
  assert.equal(ownerMe.team?.id, c.expectedTeamId);
  let ownerMember = (await members(owner.session.access_token)).find((row) => row.id === checkpoint.ownerId);
  assert.ok(ownerMember);
  assert.equal(ownerMember.role, "LEADER");
  assert.equal(ownerMember.supabaseId, checkpoint.originalAuthId);
  assert.notEqual(
    owner.session.user.id,
    checkpoint.originalAuthId,
    "SAML auth identity should be separate from the original billing identity.",
  );
  pass("Owner conversion preserves account ID, company team, leadership and billing UUID");

  step = "SAML-02/04: canonical owner Data API, avatar and billing access";
  ownerBoundaries ??= await createBoundaryChecks(c, owner.session.access_token, checkpoint.originalAuthId);
  await ownerBoundaries.admitted(owner.session.access_token);
  pass("SAML-02/04: Admitted owner retains the original Data API identity, avatar and billing access");

  step = "SSO activation and ordinary-login denial";
  settings = await api("company-sso/settings", owner.session.access_token);
  assert.equal(settings.required, true);
  await required(original.access_token);
  await ownerBoundaries.denied(original.access_token);
  pass("SAML-04: Required SSO blocks the original password session across Java, Data API, Storage and billing");

  step = "new employee admission";
  const employee = await companyLogin("employee");
  const employeeMe = await me(employee.session.access_token);
  assert.equal(employeeMe.team?.id, c.expectedTeamId);
  assert.notEqual(employeeMe.id, checkpoint.ownerId);
  if (checkpoint.employeeId) assert.equal(employeeMe.id, checkpoint.employeeId);
  const member = (await members(owner.session.access_token)).find((row) => row.id === employeeMe.id);
  assert.equal(member?.role, "MEMBER");
  assert.equal(member.supabaseId, checkpoint.employeeAuthId);
  checkpoint.employeeId = employeeMe.id;
  await save("checkpoint.json", checkpoint);
  pass("Unadmitted SAML session is denied; admitted employee joins the correct team as Member");

  step = "SAML-04: admitted employee Data API, Storage and billing access";
  const employeeBoundaries = await createBoundaryChecks(c, employee.session.access_token, employee.session.user.id);
  await employeeBoundaries.admitted(employee.session.access_token);

  step = "membership restrictions";
  const leave = await api(`team/${c.expectedTeamId}/leave`, employee.session.access_token, {}, { expected: [400] });
  assert.match(leave.error, /company manages this team/i);
  const stillMember = (await members(owner.session.access_token)).some((row) => row.id === employeeMe.id);
  assert.ok(stillMember, "Denied Leave must preserve membership.");
  pass("Employee cannot leave the managed team");

  step = "refresh and leader removal";
  const refreshed = await auth("token?grant_type=refresh_token", { refresh_token: employee.session.refresh_token });
  assertSaml(refreshed, employee.provider);
  assert.equal((await me(refreshed.access_token)).id, employeeMe.id);
  await employeeBoundaries.admitted(refreshed.access_token);
  const connectedCount = async () => (await api("company-sso/settings", owner.session.access_token)).connectedUserCount;
  const beforeRemoval = await connectedCount();
  await api(`team/${c.expectedTeamId}/members/${employeeMe.id}`, owner.session.access_token, undefined, { method: "DELETE" });
  assert.equal(await connectedCount(), beforeRemoval - 1);
  await required(employee.session.access_token);
  await required(refreshed.access_token);
  await employeeBoundaries.denied(employee.session.access_token);
  await employeeBoundaries.denied(refreshed.access_token);
  const refreshedAfterRemoval = await auth("token?grant_type=refresh_token", { refresh_token: refreshed.refresh_token });
  await required(refreshedAfterRemoval.access_token);
  await employeeBoundaries.denied(refreshedAfterRemoval.access_token);
  pass("SAML-06: Removal rejects admitted and refreshed sessions across Java, Data API, uncached Storage and billing");

  step = "fresh SAML rejoin";
  const rejoined = await companyLogin("employee");
  assert.equal(await connectedCount(), beforeRemoval);
  assert.equal((await me(rejoined.session.access_token)).id, employeeMe.id);
  assert.equal((await members(owner.session.access_token)).find((row) => row.id === employeeMe.id)?.role, "MEMBER");
  await employeeBoundaries.admitted(rejoined.session.access_token);
  await required(refreshedAfterRemoval.access_token);
  await employeeBoundaries.denied(refreshedAfterRemoval.access_token);
  pass("Fresh SAML rejoin preserves the user as Member and cannot revive the old session");
  step = "boundary fixture cleanup";
  await employeeBoundaries.cleanup(rejoined.session.access_token);
  await ownerBoundaries.cleanup(owner.session.access_token);
  await save("result.json", {
    status: "passed",
    at: new Date().toISOString(),
    projectRef: c.projectRef,
    teamId: c.expectedTeamId,
    connectionId: settings.connectionId,
    mcpTested: c.testMcp === true,
    checks: passed,
    limitations: [...new Set([...ownerBoundaries.limitations, ...employeeBoundaries.limitations])],
  });
  console.log(`Live SAML acceptance passed. Company link: ${c.appUrl}/company-sso?connection=${settings.connectionId}`);
}

try {
  await main();
} catch (error) {
  // Browser errors can include assertion URLs or tokens. Persist only the failing stage.
  console.error(
    `FAIL ${step}. Check the prerequisites in testing/enterprise-sso/README.md; no credential-bearing browser traces are saved.`,
  );
  const location = error instanceof Error && error.stack?.match(/(?:run|mcp|boundaries|lib)\.mts:\d+:\d+/)?.[0];
  if (location) console.error(`Failing harness assertion: ${location}`);
  if (error instanceof assert.AssertionError && !error.generatedMessage) {
    console.error(error.message.split("\n")[0]);
  }
  await save("result.json", { status: "failed", at: new Date().toISOString(), failedStep: step, checks: passed }).catch(
    () => {},
  );
  process.exitCode = 1;
} finally {
  await browser?.close();
}
