import { execFileSync } from "node:child_process";
import { existsSync, globSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { OLD_PORT, NEW_PORT, ROLES, appErrors, appLog, ask, base, dropVolume, here, login, readJson, removeLeaks, sampleList, seed, startApp, stopApp, workspace, writeJson } from "./lib.mts";
import type { Role } from "./lib.mts";
import { group, keyboard, measure } from "./measure.ts";
import type { Problem } from "./measure.ts";
import type { Check, Fix, Issue, Mission, Retest, TestResult } from "./report.mts";
import { buildReport } from "./report.mts";

const SMART = "claude-opus-5-6";
const FAST = "claude-sonnet-5-6";
const NEW_IMAGE = process.env.NEW_IMAGE ?? "";
const OLD_IMAGE = process.env.OLD_IMAGE ?? "stirlingtools/stirling-pdf:latest";
const volumes: string[] = [];
const newVolume = () => volumes[volumes.push(`aiqa-${Date.now()}`) - 1];
const requirements = () => process.env.REQUIREMENTS?.trim() || "(none given: test what the change touches)";

const text = { type: "string" };
const list = (items: object) => ({ type: "array", items });
const pick = (...values: string[]) => ({ type: "string", enum: values });
const object = (properties: Record<string, object>, optional: string[] = []) => ({
  type: "object", properties, additionalProperties: false,
  required: Object.keys(properties).filter((k) => !optional.includes(k)),
});

const finding = {
  title: text,
  category: pick("functional", "visual", "usability", "responsive", "permissions", "accessibility", "performance", "upgrade"),
  severity: pick("high", "medium", "low"),
  role: pick(...Object.keys(ROLES)),
  screen: pick("desktop", "mobile"),
  steps: list(text),
  expected: text,
  actual: text,
  screenshot: text,
  in_last_release: pick("yes", "no", "not_checked"),
};

/** Turns the diff and requirements into independent missions, one runner each. */
async function plan(repo: string, diffFile: string, testers: number, out: string) {
  const missions = list(object({
    title: text,
    role: pick(...Object.keys(ROLES)),
    screen: pick("desktop", "mobile"),
    data: pick("fresh", "upgraded"),
    goal: text,
    checks: list(text),
  }));
  const answer = await ask<{ missions: Mission[] }>({
    stage: "plan", prompt: "plan.md", model: SMART, share: 0.05, cwd: path.resolve(repo),
    tools: ["Read", "Grep", "Glob"], schema: object({ missions }),
    data: `Number of missions: ${testers}\nLicensed (teams and the leader role exist): ${Boolean(process.env.PREMIUM_KEY)}\n\n<requirements>\n${requirements()}\n</requirements>\n\n<diff>\n${readFileSync(diffFile, "utf8").slice(0, 200_000)}\n</diff>`,
  });
  if (!answer.output?.missions.length) throw new Error(`no plan: ${answer.error}`);
  const profiles: Mission[] = process.env.PROFILES === "true" ? readJson(path.join(here, "profiles.json")) : [];
  answer.output.missions = [...answer.output.missions.slice(0, testers), ...profiles];
  writeJson(path.join(out, "plan.json"), answer);
}

/** New build on NEW_PORT, last release on OLD_PORT. `upgraded` carries the old data into the new build. */
async function bothApps(upgraded: boolean): Promise<Role[]> {
  const volume = upgraded ? newVolume() : undefined;
  const fresh = async () => {
    if (volume) {
      await startApp(OLD_IMAGE, NEW_PORT, volume);
      await seed(NEW_PORT);
      stopApp(NEW_PORT);
    }
    await startApp(NEW_IMAGE, NEW_PORT, volume);
    if (!volume) await seed(NEW_PORT);
  };
  const [roles] = await Promise.all([startApp(OLD_IMAGE, OLD_PORT).then(() => seed(OLD_PORT)), fresh()]);
  return roles;
}

const accounts = (roles: readonly Role[]) =>
  roles.map((r) => `- ${r}: ${ROLES[r] ? `${ROLES[r].username} / ${ROLES[r].password}` : "do not sign in"}`).join("\n");

/** Lets an agent write files to upload, but only among its own samples. */
const MAKE_FILES = { tools: ["Read", "Write"], allow: ["Edit(./samples/**)"] };

const appInfo = (roles: readonly Role[], other = "Last release") =>
  `New build: ${base(NEW_PORT)}\n${other}: ${base(OLD_PORT)}\nAccounts (same on both):\n${accounts(roles)}\nSample files (make other PDFs with the app itself, and text files such as CSV, HTML or JSON by writing them into samples/):\n${sampleList}`;

async function test(planFile: string, index: number, out: string) {
  const { missions }: { missions: Mission[] } = readJson(planFile).output;
  const mission = missions[index];
  const roles = await bothApps(mission.data === "upgraded");
  if (!roles.includes(mission.role)) mission.role = "member";
  const cwd = workspace(path.join(out, `test-${index}`));
  const answer = await ask<TestResult>({
    stage: `test-${index}`, prompt: "test.md", model: FAST, share: 0.4 / missions.length, cwd,
    ...MAKE_FILES, browser: { mobile: mission.screen === "mobile" },
    schema: object({
      checked: list(object({ what: text, result: pick("works", "broken", "could_not_check") })),
      findings: list(object(finding)),
    }),
    data: `${appInfo([mission.role])}\n\n${mission.screen === "mobile" ? "Your browser is an emulated phone. Clicks are real finger taps. Do not resize it. Of the mouse tools use only the wheel, to scroll.\n\n" : ""}<requirements>\n${requirements()}\n</requirements>\n\n<mission>\n${JSON.stringify(mission, null, 2)}\n</mission>`,
  });
  writeJson(path.join(cwd, "result.json"), { ...answer, mission, unlicensed: Boolean(process.env.PREMIUM_KEY) && !roles.includes("leader"), appErrors: appErrors(NEW_PORT), measured: measured(cwd) });
}

/** What was measured at each of the tester's screenshots. Nothing to compare with if they never opened the last release. */
function measured(cwd: string) {
  const file = path.join(cwd, "measured.jsonl");
  const all = existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
  const old = new Set(all.filter((p) => p.port === String(OLD_PORT)).map((p) => p.key));
  return group(all.filter((p) => p.port === String(NEW_PORT) && !old.has(p.key)));
}

/** One agent merges duplicates and tries to reproduce each finding, so testers never mark their own work. */
async function confirm(results: string, out: string) {
  const tests = globSync(`${results}/**/result.json`).map((f) => readJson(f));
  const findings = tests.flatMap((t) => (t.output?.findings ?? []).map((f: object) => ({ from: t.stage, data: t.mission.data, ...f })));
  const scans: { added: object[] }[] = globSync(`${results}/**/screens.json`).map((f) => readJson(f));
  const measured = [...scans.flatMap((s) => s.added), ...tests.flatMap((t) => t.measured ?? [])].slice(0, 25);
  const logs = [...new Set(tests.flatMap((t) => t.appErrors ?? []))].slice(0, 40);
  const cwd = workspace(path.join(out, "confirm"));
  if (!findings.length && !measured.length) return writeJson(path.join(cwd, "confirm.json"), { stage: "confirm", complete: true, cost: 0, minutes: 0, output: { issues: [] } });
  const roles = await bothApps(findings.length > 0 && findings.every((f) => f.data === "upgraded"));
  const answer = await ask<{ issues: Issue[] }>({
    stage: "confirm", prompt: "confirm.md", model: FAST, share: 0.18, cwd, ...MAKE_FILES, browser: { mobile: false },
    schema: object({ issues: list(object({
      id: text, ...finding, verdict: pick("confirmed", "not_reproduced", "intended"), reason: text, found_by: list(text),
    })) }),
    data: `${appInfo(roles)}\n\n<requirements>\n${requirements()}\n</requirements>\n\n<findings>\n${JSON.stringify(findings, null, 2)}\n</findings>\n\n<measured>\n${JSON.stringify(measured, null, 2)}\n</measured>\n\n<app_log_errors>\n${logs.join("\n")}\n</app_log_errors>`,
  });
  writeJson(path.join(cwd, "confirm.json"), answer);
}

const FIXABLE = ["app", "frontend/src", "frontend/public", "engine/src"];

/** Edits the checkout only. Building, pushing and retesting happen in jobs that hold no model key. */
async function fix(confirmFile: string, repo: string, out: string) {
  const issues: Issue[] = (readJson(confirmFile).output?.issues ?? []).filter((i: Issue) => i.verdict === "confirmed" && i.in_last_release !== "yes");
  const cwd = path.resolve(repo);
  const answer = issues.length
    ? await ask<{ fixes: Fix[] }>({
        stage: "fix", prompt: "fix.md", model: FAST, share: 0.25, cwd,
        tools: ["Read", "Grep", "Glob", "Edit", "Write"],
        allow: FIXABLE.map((d) => `Edit(./${d}/**)`),
        schema: object({ fixes: list(object({ id: text, status: pick("fixed", "skipped"), explanation: text })) }),
        data: `<requirements>\n${requirements()}\n</requirements>\n\n<issues>\n${JSON.stringify(issues, null, 2)}\n</issues>`,
      })
    : { stage: "fix", complete: true, cost: 0, minutes: 0, output: { fixes: [] } };
  writeJson(path.join(out, "fix.json"), answer);
  const git = (...args: string[]) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", maxBuffer: 1 << 28 });
  git("add", "-A", "--", ...FIXABLE);
  writeFileSync(path.join(out, "fix.patch"), git("diff", "--cached", "--binary"));
}

/** NEW_IMAGE is the fixed build here, and OLD_IMAGE the same branch before the fix. */
async function retest(confirmFile: string, fixFile: string, out: string) {
  const fixed = new Set((readJson(fixFile).output?.fixes ?? []).filter((f: Fix) => f.status === "fixed").map((f: Fix) => f.id));
  const issues = (readJson(confirmFile).output?.issues ?? []).filter((i: Issue) => fixed.has(i.id));
  const roles = await bothApps(false);
  const cwd = workspace(path.join(out, "retest"));
  const answer = await ask<{ results: Retest[] }>({
    stage: "retest", prompt: "retest.md", model: FAST, share: 0.12, cwd, ...MAKE_FILES, browser: { mobile: false },
    schema: object({ results: list(object({ id: text, result: pick("fixed", "still_broken", "broke_something_else", "could_not_check"), note: text, screenshot: text })) }),
    data: `${appInfo(roles, "The build before the fix")}\n\n<issues>\n${JSON.stringify(issues, null, 2)}\n</issues>`,
  });
  writeJson(path.join(cwd, "retest.json"), answer);
}

/** Seeds the last release, swaps the image on the same data, and checks nothing was lost. No AI. */
async function upgrade(out: string) {
  const checks: Check[] = [];
  const check = (name: string, ok: boolean, detail = "") => checks.push({ name, ok, detail });
  const settings = () => {
    const yml = execFileSync("docker", ["exec", `aiqa-${NEW_PORT}`, "cat", "/configs/settings.yml"], { encoding: "utf8" });
    const at: string[] = [];
    return new Map(yml.split("\n").filter((l) => /^ *[\w-]+:/.test(l)).map((l) => {
      const depth = l.search(/\S/) / 2;
      at.splice(depth, Infinity, l.trim().replace(/:.*/, ""));
      return [at.join("."), l.replace(/^[^:]*:\s*/, "").replace(/\s+#.*/, "")];
    }));
  };
  const users = async () => {
    const headers = { Authorization: `Bearer ${await login(NEW_PORT, "admin")}` };
    const res = await fetch(`${base(NEW_PORT)}/api/v1/proprietary/ui-data/admin-settings`, { headers });
    const rows: { username: string; rolesAsString?: string; team?: { name: string } }[] = (await res.json()).users;
    return Object.fromEntries(rows.map((u) => [u.username, `${u.rolesAsString} / ${u.team?.name}`]));
  };
  const volume = newVolume();
  await startApp(OLD_IMAGE, NEW_PORT, volume);
  const roles = await seed(NEW_PORT);
  const before = { settings: settings(), users: await users() };
  stopApp(NEW_PORT);
  try {
    await startApp(NEW_IMAGE, NEW_PORT, volume);
    check("New build starts on the last release's data", true);
    for (const role of roles.filter((r) => ROLES[r])) check(`${role} can still sign in`, Boolean(await login(NEW_PORT, role)));
    const after = await users();
    const moved = Object.entries(before.users).filter(([name, was]) => after[name] !== was);
    check("Every user keeps their role and team", !moved.length, moved.map(([n, was]) => `${n}: ${was} became ${after[n]}`).join("; "));
    const now = settings();
    const lost = [...before.settings.keys()].filter((k) => !now.has(k));
    check("No setting names disappear", !lost.length, lost.join(", "));
    // Names only: a value could be a secret, and this file is public.
    const changed = [...before.settings].filter(([k, was]) => now.has(k) && now.get(k) !== was && !k.endsWith("appVersion")).map(([k]) => k);
    check("No setting values change", !changed.length, changed.join(", "));
    const errors = appErrors(NEW_PORT);
    check("No errors logged on first start", !errors.length, errors.slice(0, 5).join("\n"));
  } catch (e) {
    check("New build starts on the last release's data", false, (e as Error).message.slice(0, 2000));
  }
  stopApp(NEW_PORT);
  try {
    await startApp(OLD_IMAGE, NEW_PORT, volume);
    check("Going back to the last release still works", Boolean(await login(NEW_PORT, "admin")));
  } catch (e) {
    check("Going back to the last release still works", false, (e as Error).message.slice(0, 2000));
  }
  writeJson(path.join(out, "upgrade.json"), checks);
}

const TOOLS = [
  "merge", "split", "compress", "convert", "rotate", "crop", "flatten", "repair", "pdf-to-pdfa", "add-password", "remove-password",
  "change-permissions", "cert-sign", "validate-signature", "sanitize", "ocr", "watermark", "add-image", "add-stamp", "add-page-numbers",
  "redact", "remove-pages", "extract-pages", "reorganize-pages", "page-layout", "scale-pages", "booklet-imposition", "annotate",
  "extract-images", "adjust-contrast", "replace-color-pdf", "change-metadata", "get-pdf-info", "add-attachments", "overlay-pdfs",
  "edit-table-of-contents", "compare", "multi-tool", "automate", "sign", "add-text", "pdf-text-editor", "read",
];
const PAGES = ["", "login", ...TOOLS, "settings/general", "settings/people", "settings/teams", "settings/adminGeneral", "settings/adminSecurity", "processor"];
const VIEWS = {
  desktop: { viewport: { width: 1440, height: 900 }, colorScheme: "light" },
  dark: { viewport: { width: 1440, height: 900 }, colorScheme: "dark" },
  phone: { viewport: { width: 412, height: 915 }, colorScheme: "light", isMobile: true, hasTouch: true },
} as const;

/** Opens every main page of both builds in each view and reports only what the new build made worse. No AI. */
async function screens(out: string) {
  await bothApps(false);
  const browser = await chromium.launch();
  const found = { [OLD_PORT]: [], [NEW_PORT]: [] } as Record<number, (Problem & { screen: string })[]>;
  const skipped: string[] = [];
  const visit = async (port: number, view: keyof typeof VIEWS) => {
    const context = await browser.newContext({ ...VIEWS[view], baseURL: base(port) });
    const token = await login(port, "admin");
    await context.addInitScript((jwt) => {
      localStorage.setItem("onboarding::completed", "true");
      localStorage.setItem("onboarding::tours-tooltip-shown", "true");
      if (!location.pathname.startsWith("/login")) localStorage.setItem("stirling_jwt", jwt);
    }, token!);
    for (const route of PAGES) {
      const page = await context.newPage();
      const screen = `/${route} (${view})`;
      const add = (kind: string, where: string, detail: string) => found[port].push({ kind, where, detail, screen, key: `${kind}|${where}` });
      page.on("pageerror", (e) => add("script error", e.message.split("\n")[0].slice(0, 160), "Uncaught error in the browser"));
      page.on("response", (r) => r.status() >= 500 && add("server error", new URL(r.url()).pathname, `HTTP ${r.status()}`));
      try {
        await page.goto(`/${route}`);
        await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
        await page.waitForTimeout(400);
        found[port].push(...(await measure(page)).map((p) => ({ ...p, screen })));
        if (view === "desktop") found[port].push(...(await keyboard(page)).map((p) => ({ ...p, screen })));
      } catch (e) {
        skipped.push(`${screen} on ${port}: ${(e as Error).message.split("\n")[0]}`);
      }
      await page.close();
    }
    await context.close();
  };
  const views = Object.keys(VIEWS) as (keyof typeof VIEWS)[];
  await Promise.all([OLD_PORT, NEW_PORT].flatMap((port) => views.map((view) => visit(port, view))));
  await browser.close();
  const old = new Set(found[OLD_PORT].map((p) => p.key));
  const all = group(found[NEW_PORT]);
  writeJson(path.join(out, "screens.json"), {
    pages: PAGES.length * Object.keys(VIEWS).length, skipped,
    added: all.filter((p) => !old.has(p.key)), existing: all.filter((p) => old.has(p.key)),
  });
}

const median = (xs: number[]) => xs.toSorted((a, b) => a - b)[Math.floor(xs.length / 2)];
const sample = (n: number) => new Blob([readFileSync(path.join(import.meta.dirname, "..", `test_pdf_${n}.pdf`))], { type: "application/pdf" });

/** Times both builds side by side on one machine, alternating, so a slow runner slows both alike. No AI. */
async function speed(out: string) {
  await bothApps(false);
  const browser = await chromium.launch();
  const ports = { old: OLD_PORT, new: NEW_PORT };
  const page = async (port: number) => {
    const context = await browser.newContext();
    const tab = await context.newPage();
    let bytes = 0;
    tab.on("response", (r) => (bytes += Number(r.headers()["content-length"] ?? 0)));
    const start = performance.now();
    await tab.goto(`${base(port)}/login`);
    await tab.locator("#email").waitFor();
    const ms = performance.now() - start;
    await context.close();
    return { ms, kb: bytes / 1024 };
  };
  const tool = async (port: number, route: string, files: Blob[], fields: Record<string, string>, token?: string) => {
    const body = new FormData();
    files.forEach((f, i) => body.append("fileInput", f, `${i}.pdf`));
    for (const [k, v] of Object.entries(fields)) body.append(k, v);
    const headers = { Authorization: `Bearer ${token ?? (await login(port, "admin"))}` };
    const start = performance.now();
    const res = await fetch(`${base(port)}/api/v1/${route}`, { method: "POST", headers, body });
    const result = await res.blob();
    if (!res.ok) throw new Error(`${route} on ${port}: HTTP ${res.status}`);
    return { ms: performance.now() - start, result };
  };
  const samples = [1, 2, 3, 4].map(sample);
  const merge = { sortType: "orderProvided" };
  // The samples alone finish in about 10 ms, too quick for a slowdown to show.
  const big = (await tool(OLD_PORT, "general/merge-pdfs", Array(40).fill(samples).flat(), merge)).result;
  const jobs: Record<string, (port: number) => Promise<number>> = {
    "Sign-in page ready": async (p) => (await page(p)).ms,
    "Sign-in page download": async (p) => (await page(p)).kb,
    "Merge": async (p) => (await tool(p, "general/merge-pdfs", Array(6).fill(big), merge)).ms,
    "Compress": async (p) => (await tool(p, "misc/compress-pdf", [big], { optimizeLevel: "3" })).ms,
    "Flatten": async (p) => (await tool(p, "misc/flatten", [samples[0]], { flattenOnlyForms: "false" })).ms,
  };
  const checks: Check[] = [];
  const compare = (name: string, was: number, now: number, slack: number, unit: string) =>
    checks.push({ name, ok: now <= was * 1.3 || now - was <= slack, detail: `${was.toFixed(0)} ${unit} before, ${now.toFixed(0)} ${unit} now` });
  for (const [name, job] of Object.entries(jobs)) {
    const runs = { old: [] as number[], new: [] as number[] };
    try {
      for (let i = 0; i < 9; i++) {
        for (const side of i % 2 ? (["new", "old"] as const) : (["old", "new"] as const)) {
          const value = await job(ports[side]);
          if (i > 1) runs[side].push(value);
        }
      }
      compare(name, median(runs.old), median(runs.new), 50, name.startsWith("Sign-in page download") ? "KB" : "ms");
    } catch (e) {
      checks.push({ name, ok: false, detail: (e as Error).message });
    }
  }
  await browser.close();

  // Many people at once is where locks and memory leaks show. Each side runs alone, so they do not slow each other.
  const crowd = async (port: number) => {
    const token = await login(port, "admin");
    const start = performance.now();
    const results = await Promise.all(Array.from({ length: 20 }, () =>
      tool(port, "misc/compress-pdf", [big], { optimizeLevel: "3" }, token).then(() => true, () => false)));
    return { ms: performance.now() - start, failed: results.filter((ok) => !ok).length };
  };
  const before = [await crowd(OLD_PORT), await crowd(OLD_PORT)].at(-1)!;
  const after = [await crowd(NEW_PORT), await crowd(NEW_PORT)].at(-1)!;
  compare("20 compressions at once", before.ms, after.ms, 500, "ms");
  checks.push({ name: "20 compressions at once all succeed", ok: after.failed <= before.failed, detail: `${before.failed} failed before, ${after.failed} now` });
  const memory = (port: number) => Number(execFileSync("docker", ["exec", `aiqa-${port}`, "cat", "/sys/fs/cgroup/memory.peak"], { encoding: "utf8" })) / 2 ** 20;
  compare("Most memory used", memory(OLD_PORT), memory(NEW_PORT), 200, "MB");
  const size = (image: string) => Number(execFileSync("docker", ["image", "inspect", image, "--format", "{{.Size}}"], { encoding: "utf8" })) / 2 ** 20;
  compare("Image size", size(OLD_IMAGE), size(NEW_IMAGE), 100, "MB");
  const errors = appErrors(NEW_PORT);
  checks.push({ name: "No errors logged under load", ok: !errors.length, detail: errors.slice(0, 5).join("\n") });
  // Each start runs alone: two at once share the processor and can differ by seconds.
  [NEW_PORT, OLD_PORT].forEach(stopApp);
  const starts = { old: [] as number[], new: [] as number[] };
  for (const side of ["old", "new", "new", "old"] as const) {
    await startApp(side === "old" ? OLD_IMAGE : NEW_IMAGE, NEW_PORT);
    starts[side].push(Number(/Started \S+ in ([\d.]+) seconds/.exec(appLog(NEW_PORT))?.[1]) * 1000);
    stopApp(NEW_PORT);
  }
  compare("Start-up", Math.min(...starts.old), Math.min(...starts.new), 1500, "ms");
  writeJson(path.join(out, "speed.json"), checks);
}

const [command, ...args] = process.argv.slice(2);
const commands: Record<string, () => unknown> = {
  plan: () => plan(args[0], args[1], Number(args[2]), args[3]),
  test: () => test(args[0], Number(args[1]), args[2]),
  confirm: () => confirm(args[0], args[1]),
  fix: () => fix(args[0], args[1], args[2]),
  retest: () => retest(args[0], args[1], args[2]),
  upgrade: () => upgrade(args[0]),
  speed: () => speed(args[0]),
  screens: () => screens(args[0]),
  report: () => buildReport(args[0], args[1]),
};
if (!commands[command]) throw new Error(`Usage: run.mts ${Object.keys(commands).join("|")}`);
try {
  await commands[command]();
} finally {
  if (!["plan", "fix", "report"].includes(command)) [NEW_PORT, OLD_PORT].forEach(stopApp);
  volumes.forEach(dropVolume);
  removeLeaks(args.at(-1)!);
}
