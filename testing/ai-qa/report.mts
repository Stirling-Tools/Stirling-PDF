import { existsSync, globSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Answer, Role } from "./lib.mts";
import { readJson } from "./lib.mts";
import type { Problem } from "./measure.ts";

export interface Mission { title: string; role: Role; screen: "desktop" | "mobile"; data: "fresh" | "upgraded"; goal: string; checks: string[]; profile?: boolean }
interface Finding { title: string; category: string; severity: "high" | "medium" | "low"; role: Role; screen: string; steps: string[]; expected: string; actual: string; screenshot: string; files: string[]; in_last_release: "yes" | "no" | "not_checked" }
export interface Issue extends Finding { id: string; verdict: "confirmed" | "not_reproduced" | "intended"; reason: string; found_by: string[] }
export interface TestResult { checked: { what: string; result: "works" | "broken" | "could_not_check" }[]; findings: Finding[] }
export interface Fix { id: string; status: "fixed" | "skipped"; explanation: string }
export interface Retest { id: string; result: "fixed" | "still_broken" | "broke_something_else" | "could_not_check"; note: string; screenshot: string }
export interface Check { name: string; ok: boolean; detail: string }
type Measured = Problem & { screens: string[] };
type Tested = Answer<TestResult> & { mission: Mission; unlicensed?: boolean; measured?: Measured[] };
interface Scan { pages: number; skipped: string[]; added: Measured[]; existing: Measured[] }

const SEVERITY = { high: 0, medium: 1, low: 2 };
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** Everything the run produced, read from whichever files exist: a stage that never ran is itself a result. */
export function collect(dir: string) {
  const find = (name: string) => globSync(`**/${name}`, { cwd: dir }).map((f) => path.join(dir, f));
  const one = <T,>(name: string): T | undefined => (find(name)[0] ? readJson(find(name)[0]) : undefined);
  const plan = one<Answer<{ missions: Mission[] }>>("plan.json");
  const tests = find("result.json").map((f): Tested => readJson(f)).sort((a, b) => a.stage.localeCompare(b.stage, "en", { numeric: true }));
  const confirm = one<Answer<{ issues: Issue[] }>>("confirm.json");
  const fix = one<Answer<{ fixes: Fix[] }>>("fix.json");
  const retest = one<Answer<{ results: Retest[] }>>("retest.json");
  const upgrade = one<Check[]>("upgrade.json");
  const speed = one<Check[]>("speed.json");
  const scan = one<Scan>("screens.json");

  const issues = (confirm?.output?.issues ?? []).toSorted((a, b) => SEVERITY[a.severity] - SEVERITY[b.severity]).map((issue) => ({
    ...issue,
    fix: fix?.output?.fixes.find((f) => f.id === issue.id),
    retest: retest?.output?.results.find((r) => r.id === issue.id),
  }));
  const real = issues.filter((i) => i.verdict === "confirmed");
  const gaps: string[] = [];
  if (!plan?.output) gaps.push("Planning did not finish, so nothing was tested.");
  const missing = (plan?.output?.missions.length ?? 0) - tests.length;
  if (missing > 0) gaps.push(`${missing} tester(s) never reported back.`);
  for (const t of tests.filter((t) => !t.complete)) gaps.push(`Tester "${t.mission.title}" stopped early (${t.error}).`);
  if (tests.some((t) => t.unlicensed)) gaps.push("The app did not accept the licence key, so paid features, teams and the leader role were not tested.");
  if (!confirm?.complete) gaps.push(`Findings were not fully confirmed${confirm?.output ? "" : ", so they are listed in the report unchecked"}.`);
  if (!upgrade) gaps.push("The upgrade check was not run or did not finish.");
  if (!speed && process.env.GITHUB_ACTIONS) gaps.push("The speed check was not run or did not finish.");
  if (!scan) gaps.push("The screen scan was not run or did not finish.");
  if (scan?.skipped.length) gaps.push(`The screen scan could not open ${scan.skipped.length} page(s): ${scan.skipped.slice(0, 3).join("; ")}.`);
  const fixedIds = fix?.output?.fixes.filter((f) => f.status === "fixed") ?? [];
  if (fixedIds.length && !retest?.complete) gaps.push("Fixes were written but not fully retested.");
  if (process.env.FIX_TESTS === "failure") gaps.push("Unit tests near the fixes fail. See the fix-build job.");

  return {
    tests, real, gaps, upgrade: upgrade ?? [], speed: speed ?? [], scan,
    measured: tests.flatMap((t) => t.measured ?? []),
    other: confirm?.output
      ? issues.filter((i) => i.verdict !== "confirmed").map((i) => `${i.title}: ${i.verdict.replace("_", " ")}. ${i.reason}`)
      : tests.flatMap((t) => (t.output?.findings ?? []).map((f) => `${f.title} (${f.severity}, ${f.role}): not checked by a second agent. ${f.actual}`)),
    proven: real.filter((i) => i.retest?.result === "fixed"),
    open: real.filter((i) => i.retest?.result !== "fixed" && i.in_last_release !== "yes"),
    existing: real.filter((i) => i.in_last_release === "yes"),
    cost: [plan, ...tests, confirm, fix, retest].reduce((sum, a) => sum + (a?.cost ?? 0), 0),
  };
}

const state = (i: { fix?: Fix; retest?: Retest; in_last_release: string }) =>
  i.retest ? { fixed: "Fixed and retested", still_broken: "Fix did not work", broke_something_else: "Fix broke something else", could_not_check: "Fixed, not retested" }[i.retest.result]
  : i.fix?.status === "fixed" ? "Fixed, not retested"
  : i.fix ? `Needs a developer: ${i.fix.explanation}`
  : i.in_last_release === "yes" ? "Already in the last release, left alone"
  : "Open";

export function buildReport(dir: string, out: string) {
  const r = collect(dir);
  const failed = [...r.upgrade, ...r.speed].filter((c) => !c.ok);
  const counts = `${r.open.length} new problem(s) open, ${r.proven.length} fixed, ${r.existing.length} already in the last release, ${failed.length} failed measurement(s)`;
  const headline = r.gaps.length ? `Incomplete run: ${counts}` : counts;
  const branch = process.env.BRANCH ?? "";
  const fixBranch = process.env.FIX_BRANCH ?? "";
  const checksRun = r.tests.flatMap((t) => t.output?.checked ?? []);
  const unchecked = checksRun.filter((c) => c.result === "could_not_check");
  const scanned = r.scan ? `${r.scan.pages} screens measured (${r.scan.added.length} new problem(s)), ` : "";
  const facts = `${r.tests.length} testers, ${checksRun.length} things checked, ${unchecked.length} could not be checked, ${scanned}$${r.cost.toFixed(2)} in model use`;

  const cell = (s: unknown) => String(s ?? "").replaceAll("|", "\\|").replace(/\s*\n\s*/g, " ");
  const md = [
    `## ${headline}`, "", `Branch \`${branch}\`. ${facts}.`, "",
    ...(fixBranch ? [`Fixes are on branch \`${fixBranch}\`.`, ""] : []),
    ...r.gaps.map((g) => `- **Gap:** ${g}`), "",
    ...(r.real.length ? ["| Severity | Problem | Type | Role | New? | State |", "|---|---|---|---|---|---|",
      ...r.real.map((i) => `| ${i.severity} | ${cell(i.title)} | ${i.category} | ${i.role} | ${{ no: "new", yes: "existing", not_checked: "unknown" }[i.in_last_release]} | ${cell(state(i))} |`), ""] : []),
    ...(failed.length ? ["**Failed measurements**", "", ...failed.map((c) => `- ${c.name}: ${cell(c.detail)}`), ""] : []),
    "Screenshots, steps and full coverage are in `report.html`. On GitHub, download `ai-qa-report`.", "",
  ].join("\n");

  const images = new Map(globSync("**/*.{png,jpeg,jpg}", { cwd: dir }).map((f) => [f.replaceAll("\\", "/"), path.join(dir, f)]));
  const shot = (stage: string, name: string | undefined, caption: string) => {
    const wanted = path.basename((name ?? "").replaceAll("\\", "/"));
    const hit = wanted && [...images].find(([f]) => f.includes(`${stage}/`) && path.basename(f) === wanted);
    if (!hit || !existsSync(hit[1])) return "";
    return `<figure><img alt="${esc(caption)}" src="data:image/${wanted.endsWith("png") ? "png" : "jpeg"};base64,${readFileSync(hit[1]).toString("base64")}"><figcaption>${esc(caption)}</figcaption></figure>`;
  };
  const issueHtml = (i: (typeof r.real)[number]) => `<details ${i.severity === "high" ? "open" : ""}><summary><b class="${i.severity}">${i.severity}</b> ${esc(i.title)} <i>${esc(state(i))}</i></summary>
<p>${esc(i.category)}, ${esc(i.role)}, ${esc(i.screen)}. In last release: ${esc(i.in_last_release.replace("_", " "))}.</p>
<ol>${i.steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>
<p><b>Expected:</b> ${esc(i.expected)}<br><b>Actual:</b> ${esc(i.actual)}</p>
${i.fix ? `<p><b>Fix:</b> ${esc(i.fix.explanation)}</p>` : ""}${i.retest ? `<p><b>Retest:</b> ${esc(i.retest.note)}</p>` : ""}
<div class="shots">${shot("confirm", i.screenshot, "Before")}${shot("retest", i.retest?.screenshot, "After the fix")}</div></details>`;
  const table = (checks: Check[]) => `<table>${checks.map((c) => `<tr><td>${c.ok ? "Pass" : "<b class=high>Fail</b>"}</td><td>${esc(c.name)}</td><td>${esc(c.detail)}</td></tr>`).join("")}</table>`;

  const scanTable = (rows: Measured[]) => rows.length ? `<table>${rows.map((p) => `<tr><td>${esc(p.kind)}</td><td>${esc(p.where)}</td><td>${esc(p.detail)}</td><td>${esc(p.screens.slice(0, 3).join(", "))}${p.screens.length > 3 ? ` and ${p.screens.length - 3} more` : ""}</td></tr>`).join("")}</table>` : "<p>None.</p>";

  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>AI QA: ${esc(branch)}</title>
<style>:root{color-scheme:light dark}body{font:16px/1.5 system-ui;max-width:1000px;margin:2rem auto;padding:0 1rem}details{border-top:1px solid #8886;padding:.6rem 0}summary{cursor:pointer}summary i{opacity:.7}.high{color:#d33}.medium{color:#c70}.shots{display:flex;gap:1rem;flex-wrap:wrap}figure{margin:0;flex:1 1 400px}img{max-width:100%;border:1px solid #8886}td{padding:.25rem .75rem .25rem 0;vertical-align:top;white-space:pre-line}</style>
<h1>${esc(headline)}</h1><p>Branch <code>${esc(branch)}</code>. ${esc(facts)}.${fixBranch ? ` Fixes: <code>${esc(fixBranch)}</code>.` : ""}</p>
${r.gaps.length ? `<h2>Gaps in this run</h2><ul>${r.gaps.map((g) => `<li>${esc(g)}</li>`).join("")}</ul>` : ""}
<h2>New and open</h2>${r.open.map(issueHtml).join("") || "<p>None.</p>"}
<h2>Fixed and retested</h2>${r.proven.map(issueHtml).join("") || "<p>None.</p>"}
<h2>Already in the last release</h2>${r.existing.map(issueHtml).join("") || "<p>None.</p>"}
<h2>Upgrade from the last release</h2>${table(r.upgrade)}<h2>Speed against the last release</h2>${table(r.speed)}
<h2>Measured on screen</h2><p>Contrast, accessibility rules, cut-off text, overlaps, overflow and keyboard focus, measured by script on ${r.scan?.pages ?? 0} screens.</p>
<h3>Not in the last release</h3>${scanTable(r.scan?.added ?? [])}
<h3>Seen by testers, not compared</h3>${scanTable(r.measured)}
<details><summary>Already in the last release (${r.scan?.existing.length ?? 0})</summary>${scanTable(r.scan?.existing ?? [])}</details>
<h2>What each tester did</h2>${r.tests.map((t) => `<details><summary>${esc(t.mission.title)} <i>${esc(t.mission.role)}, ${esc(t.mission.screen)}, ${esc(t.mission.data)}, ${t.minutes.toFixed(0)} min, $${t.cost.toFixed(2)}</i></summary><table>${(t.output?.checked ?? []).map((c) => `<tr><td>${esc(c.result.replaceAll("_", " "))}</td><td>${esc(c.what)}</td></tr>`).join("")}</table></details>`).join("")}
<h2>Reported but not confirmed</h2><ul>${r.other.map((o) => `<li>${esc(o)}</li>`).join("") || "<li>None.</li>"}</ul></html>`;

  mkdirSync(out, { recursive: true });
  writeFileSync(path.join(out, "report.html"), html);
  writeFileSync(path.join(out, "summary.md"), md);
  console.log(md);
}
