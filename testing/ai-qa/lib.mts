import { execFileSync, spawn, spawnSync } from "node:child_process";
import { cpSync, globSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

export const here = import.meta.dirname;
export const NEW_PORT = Number(process.env.NEW_PORT ?? 8080);
export const OLD_PORT = Number(process.env.OLD_PORT ?? 8081);
const ADMIN = { username: "admin", password: "adminadmin" };
const PASSWORD = "Password123!";

/** Every account a tester can be given. `leader` needs a licence, because teams do. */
export const ROLES = {
  admin: ADMIN,
  member: { username: "member@stirling.test", password: PASSWORD },
  leader: { username: "leader@stirling.test", password: PASSWORD },
  web_only: { username: "webonly@stirling.test", password: PASSWORD },
  limited: { username: "limited@stirling.test", password: PASSWORD },
  signed_out: null,
} as const;
export type Role = keyof typeof ROLES;

const SEEDED: Partial<Record<Role, string>> = {
  member: "ROLE_USER",
  leader: "ROLE_USER",
  web_only: "ROLE_WEB_ONLY_USER",
  limited: "ROLE_EXTRA_LIMITED_API_USER",
};

export const readJson = (file: string) => JSON.parse(readFileSync(file, "utf8"));
export function writeJson(file: string, value: unknown) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, redact(JSON.stringify(value, null, 2)));
}

const SECRETS = ["ANTHROPIC_API_KEY", "PREMIUM_KEY"];

/** Run output is public on this repo, so no secret may reach a saved file. */
export function redact(text: string) {
  for (const name of SECRETS) {
    const value = process.env[name];
    if (value) text = text.replaceAll(value, `<${name}>`);
  }
  return text;
}

/** Last check before upload: deletes any file an agent saved with a secret in it, and fails the job. */
export function removeLeaks(dir: string) {
  const values = SECRETS.map((name) => process.env[name]).filter((v) => v !== undefined && v !== "") as string[];
  const files = globSync("**/*", { cwd: dir, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name));
  const leaks = files.filter((f) => values.some((v) => readFileSync(f).includes(v)));
  leaks.forEach((f) => rmSync(f));
  if (leaks.length) throw new Error(`Deleted ${leaks.length} output file(s) that held a secret: ${leaks.join(", ")}`);
}

const docker = (...args: string[]) => execFileSync("docker", args, { encoding: "utf8" });
export const base = (port: number) => `http://localhost:${port}`;

/** Starts an app on `port`, replacing any earlier one there. `volume` keeps its data between images. */
export async function startApp(image: string, port: number, volume?: string) {
  const name = `aiqa-${port}`;
  spawnSync("docker", ["rm", "-f", name]);
  const env = {
    DISABLE_ADDITIONAL_FEATURES: "false",
    SECURITY_ENABLELOGIN: "true",
    SECURITY_INITIALLOGIN_USERNAME: ADMIN.username,
    SECURITY_INITIALLOGIN_PASSWORD: ADMIN.password,
    SYSTEM_SETUPCOMPLETED: "true",
    SYSTEM_ENABLEANALYTICS: "false",
    SYSTEM_DEFAULTLOCALE: "en-US",
    ...(process.env.PREMIUM_KEY ? { PREMIUM_ENABLED: "true" } : {}),
  };
  docker(
    "run", "-d", "--name", name, "--memory", "5g", "-p", `127.0.0.1:${port}:8080`,
    ...Object.entries(env).flatMap(([k, v]) => ["-e", `${k}=${v}`]),
    // Name only, so docker reads the value from our environment and it never shows in `ps`.
    ...(process.env.PREMIUM_KEY ? ["-e", "PREMIUM_KEY"] : []),
    ...(volume ? ["-v", `${volume}-configs:/configs`, "-v", `${volume}-storage:/storage`] : []),
    image,
  );
  for (let i = 0; i < 180; i++) {
    const up = await fetch(`${base(port)}/api/v1/info/status`).then((r) => r.text(), () => "");
    if (up.includes("UP")) return name;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`${image} did not start:\n${redact(docker("logs", "--tail", "60", name))}`);
}

export function dropVolume(volume: string) {
  spawnSync("docker", ["volume", "rm", `${volume}-configs`, `${volume}-storage`]);
}

/** Stops cleanly first: H2 flushes on shutdown, and a hard kill would fake an upgrade failure. */
export function stopApp(port: number) {
  spawnSync("docker", ["stop", "-t", "30", `aiqa-${port}`]);
  spawnSync("docker", ["rm", "-f", `aiqa-${port}`]);
}

export async function login(port: number, role: Role): Promise<string | undefined> {
  const res = await fetch(`${base(port)}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(ROLES[role]),
  });
  return res.ok ? (await res.json()).session.access_token : undefined;
}

/** Creates the accounts and returns the roles that really exist on this app. */
export async function seed(port: number): Promise<Role[]> {
  const token = await login(port, "admin");
  if (!token) throw new Error("admin could not sign in");
  const headers = { Authorization: `Bearer ${token}` };
  const post = (route: string, form: Record<string, string>) =>
    fetch(`${base(port)}/api/v1/${route}`, { method: "POST", headers, body: new URLSearchParams(form) });

  const roles: Role[] = ["signed_out", "admin"];
  for (const [role, roleId] of Object.entries(SEEDED) as [Role, string][]) {
    const res = await post("user/admin/saveUser", { ...ROLES[role]!, role: roleId, authType: "WEB", forceChange: "false" });
    if (!res.ok) throw new Error(`could not create ${role}: ${res.status} ${await res.text()}`);
    if (role !== "leader") roles.push(role);
  }
  const created = await post("team/create", { name: "Finance" });
  if (!created.ok && process.env.PREMIUM_KEY) {
    console.log(`::warning::The app on port ${port} did not accept the licence key, so teams are off (HTTP ${created.status})`);
    // Only the reason: the app also logs the licence server's whole reply, and this output is public.
    const reason = /Validation code: (\w+)/g;
    console.log([...appLog(port).matchAll(reason)].at(-1)?.[0] ?? "The app gave no reason");
  }
  if (created.ok) {
    const get = (route: string) => fetch(`${base(port)}/api/v1/proprietary/ui-data/${route}`, { headers }).then((r) => r.json());
    const team = (await get("teams")).teamsWithCounts.find((t: { name: string }) => t.name === "Finance");
    const { users } = await get("admin-settings");
    const id = (role: Role) => String(users.find((u: { username: string }) => u.username === ROLES[role]!.username).id);
    for (const role of ["leader", "member"] as const) await post("team/addUser", { teamId: String(team.id), userId: id(role) });
    const owner = await post("team/setOwner", { teamId: String(team.id), userId: id("leader") });
    if (!owner.ok) throw new Error(`could not make a team leader: ${owner.status} ${await owner.text()}`);
    roles.push("leader");
  }
  return roles;
}

export function appLog(port: number) {
  const { stdout, stderr } = spawnSync("docker", ["logs", `aiqa-${port}`], { encoding: "utf8", maxBuffer: 1 << 28 });
  return redact(stdout + stderr);
}

/** Errors the app logged, so a page that looks fine but failed underneath is still caught. */
export function appErrors(port: number) {
  return appLog(port).split("\n").filter((l) => / ERROR /.test(l)).slice(0, 40);
}

export interface Ask {
  stage: string;
  prompt: string;
  data: string;
  schema: object;
  model: string;
  share: number;
  cwd: string;
  tools?: string[];
  allow?: string[];
  browser?: { mobile: boolean };
}
export interface Answer<T> { stage: string; complete: boolean; cost: number; minutes: number; error?: string; output?: T }

// browser_evaluate and browser_run_code stay out: the second runs Node next to the model key.
const BROWSER_TOOLS = [
  // The mouse tools work by position, for drawing and dragging on a page that has no elements to click.
  "mouse_click_xy", "mouse_down", "mouse_drag_xy", "mouse_move_xy", "mouse_up", "mouse_wheel",
  "click", "close", "console_messages", "drag", "file_upload", "fill_form", "find", "handle_dialog", "hover", "navigate",
  "navigate_back", "network_request", "network_requests", "press_key", "resize", "select_option", "snapshot", "tabs",
  "take_screenshot", "type", "wait_for",
].map((t) => `mcp__browser__browser_${t}`);

/** What Playwright's `--mobile` gives the page. Everything that checks a phone uses the same size. */
export const PHONE = { width: 360, height: 732 };

/** How many missions are planned for the change, whether every ready-made user joins, and the default spending cap. */
export const SIZES = {
  quick: { planned: 0, everyone: false, budget: 6 },
  full: { planned: 3, everyone: true, budget: 20 },
  thorough: { planned: 6, everyone: true, budget: 30 },
};
export const size = SIZES[(process.env.SIZE || "quick") as keyof typeof SIZES];
if (!size) throw new Error(`SIZE must be one of ${Object.keys(SIZES).join(", ")}`);

/** The most a run may spend, in dollars. `share` of it goes to this agent, a fifth of that to recovering a cut-off one. */
const BUDGET = Number(process.env.BUDGET || size.budget);

/** Runs one agent and always returns an answer: a crash or spent budget must show in the report, not vanish. */
export async function ask<T>(a: Ask): Promise<Answer<T>> {
  const started = Date.now();
  const args = [
    "-p", "--output-format", "json", "--json-schema", JSON.stringify(a.schema), "--model", a.model,
    // No project settings, hooks, skills or CLAUDE.md from the branch under test.
    "--setting-sources", "", "--strict-mcp-config", "--disable-slash-commands",
    "--permission-mode", "dontAsk", "--append-system-prompt-file", path.join(here, "prompts", a.prompt),
    "--tools", (a.tools ?? []).join(","),
  ];
  const allow = [...(a.allow ?? [])];
  if (a.browser) {
    const cli = path.join(path.dirname(createRequire(import.meta.url).resolve("@playwright/mcp/package.json")), "cli.js");
    const config = path.join(a.cwd, "browser.json");
    const videoSize = a.browser.mobile ? PHONE : { width: 1152, height: 720 };
    const recordVideo = { dir: path.join(a.cwd, "video"), size: videoSize, showActions: { cursor: "pointer" } };
    writeJson(config, { browser: { contextOptions: { recordVideo } } });
    const mcp = [cli, "--config", config, "--caps", "vision", "--headless", "--isolated", "--browser", "chromium", "--output-dir", path.join(a.cwd, "shots")];
    mcp.push(...(a.browser.mobile ? ["--mobile"] : ["--viewport-size", "1440x900"]));
    mcp.push("--init-page", path.join(here, "browser-page.ts"));
    mcp.push("--allowed-origins", `${base(NEW_PORT)};${base(OLD_PORT)}`);
    // Blank, as the browser would otherwise inherit it. CLAUDE_CODE_SUBPROCESS_ENV_SCRUB needs bubblewrap on Linux.
    const env = { ANTHROPIC_API_KEY: "", LICENSED: process.env.PREMIUM_KEY ? "true" : "", MEASURE_FILE: path.join(a.cwd, "measured.jsonl") };
    args.push("--mcp-config", JSON.stringify({ mcpServers: { browser: { command: process.execPath, args: mcp, env } } }));
    allow.push(...BROWSER_TOOLS);
  }
  if (allow.length) args.push("--allowedTools", allow.join(","));

  const limit = a.share * BUDGET;
  const first = await claude([...args, "--max-budget-usd", String(limit * 0.8)], a.data, a.cwd);
  let cost = first.total_cost_usd ?? 0;
  let output = first.structured_output;
  if (!output && first.session_id && first.num_turns > 1) {
    // A resumed session's spend includes the first run, for its limit and its total alike.
    const last = await claude(
      [...args, "--resume", first.session_id, "--max-budget-usd", String(Math.max(limit, cost + 0.2))],
      "Time is up. Do not use any more tools. Report only what you have already seen.",
      a.cwd,
    );
    cost = last.total_cost_usd ?? cost;
    output = last.structured_output;
  }
  const complete = Boolean(first.structured_output) && !first.is_error;
  const error = complete ? undefined : redact(String(first.result || first.subtype || "no answer")).slice(0, 500);
  return { stage: a.stage, complete, cost, minutes: (Date.now() - started) / 60_000, error, output };
}

/** Started from a Claude Code session, agents use its program but not its settings, such as effort. Sign-in settings stay. */
const SIGN_IN = /^CLAUDE_(CONFIG_DIR|CODE_OAUTH_TOKEN|CODE_USE_\w+)$/;
const agentEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("CLAUDE") || SIGN_IN.test(k)));
const bundled = path.join(here, "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe");
const bin = process.env.CLAUDE_BIN ?? process.env.CLAUDE_CODE_EXECPATH ?? bundled;

function claude(args: string[], input: string, cwd: string): Promise<any> {
  return new Promise((resolve) => {
    const child = spawn(bin, args, {
      cwd,
      env: { ...agentEnv(), DISABLE_AUTOUPDATER: "1" },
      timeout: 40 * 60_000,
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => resolve({ is_error: true, subtype: e.message }));
    child.on("close", (code) => {
      try {
        resolve(JSON.parse(out));
      } catch {
        resolve({ is_error: true, subtype: `exit ${code}: ${err || out}` });
      }
    });
    child.stdin.end(input);
  });
}

const FIXTURES = path.join(here, "../../frontend/src/editor/core/tests/test-fixtures");
const SAMPLES = {
  "one-page.pdf": ["sample.pdf", "1 page"],
  "three-pages.pdf": ["multi-page-sample.pdf", "3 pages, A4"],
  "eighty-pages.pdf": ["big-sample.pdf", "80 pages, US Letter"],
  "form.pdf": ["form-fields-sample.pdf", "fillable form"],
  "scan.pdf": ["scanned-no-ocr.pdf", "scanned image, no text"],
  "signed.pdf": ["signature-one.pdf", "digitally signed"],
  "locked.pdf": ["encrypted-restricted.pdf", "opens with open-pass, owner password owner-pass"],
  "damaged.pdf": ["damaged-header.pdf", "broken file header"],
  "picture.png": ["sample.png", "image"],
  "picture.jpg": ["sample.jpg", "image"],
  "picture.tiff": ["sample.tiff", "image"],
};
const ACCENTS = "Name;City;Price\r\nZoë;Málaga;1,50\r\nJürgen;Köln;10,25\r\nAnaïs;Nîmes;9,75\r\n";
/** Files an agent cannot write itself: too long, or not UTF-8. */
const MADE: Record<string, [() => string | Buffer, string]> = {
  "big.csv": [bigCsv, "20,000 rows, 30 columns"],
  "long.txt": [longText, "5,000 lines numbered `row 1` and so on, with NEEDLE on lines 5, 2500 and 5000, and one line of 5,000 characters at 100"],
  "utf16.csv": [() => Buffer.from(`\ufeff${ACCENTS}`, "utf16le"), "UTF-16, semicolons, accents, decimal commas"],
  "windows-1252.csv": [() => Buffer.from(ACCENTS, "latin1"), "the same text in Windows-1252"],
};
export const sampleList = [...Object.entries(SAMPLES), ...Object.entries(MADE)]
  .map(([name, [, what]]) => `- samples/${name}: ${what}`).join("\n");

function longText() {
  const line = (n: number) => (n === 100 ? "long ".repeat(1000) : [5, 2500, 5000].includes(n) ? `row ${n} NEEDLE` : `row ${n}`);
  return Array.from({ length: 5000 }, (_, i) => line(i + 1)).join("\n");
}

function bigCsv() {
  const columns = Array.from({ length: 30 }, (_, c) => c);
  const cell = (row: number, c: number) => (c % 3 === 0 ? `Item ${row}-${c}` : c % 3 === 1 ? (row * 7919 * c) % 100_003 : ((row * c) % 997) / 10);
  const rows = Array.from({ length: 20_000 }, (_, row) => columns.map((c) => cell(row + 1, c)).join(","));
  return [columns.map((c) => `Column ${c + 1}`).join(","), ...rows].join("\n");
}

/** A clean folder for one agent, holding only the files it may upload: the samples, and any that earlier agents wrote. */
export function workspace(dir: string, written: Record<string, string> = {}) {
  mkdirSync(path.join(dir, "shots"), { recursive: true });
  for (const [name, [file]] of Object.entries(SAMPLES)) cpSync(path.join(FIXTURES, file), path.join(dir, "samples", name));
  for (const [name, [make]] of Object.entries(MADE)) writeFileSync(path.join(dir, "samples", name), make());
  for (const [name, content] of Object.entries(written)) {
    mkdirSync(path.dirname(path.join(dir, "samples", name)), { recursive: true });
    writeFileSync(path.join(dir, "samples", name), content);
  }
  return path.resolve(dir);
}

/** The files agents wrote into samples/, so the next stage can repeat what they did. */
export function writtenFiles(dir: string): Record<string, string> {
  const samples = path.join(dir, "samples");
  const names = readdirSync(samples, { recursive: true, withFileTypes: true }).filter((f) => f.isFile())
    .map((f) => path.relative(samples, path.join(f.parentPath, f.name)).replaceAll("\\", "/"));
  return Object.fromEntries(names.filter((n) => !(n in SAMPLES) && !(n in MADE)).map((n) => [n, readFileSync(path.join(samples, n), "utf8")]));
}
