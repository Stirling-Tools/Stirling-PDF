// Which automated PRs may merge with no person involved. Anything unrecognised is held.

import { LABELS } from "./github.ts";

/** Required by the ruleset on main; must match the job name in build.yml. */
export const REQUIRED_CHECK = "All checks passed";

/** Put on by frontend-backend-licenses-update.yml when a licence needs a person. */
const LICENCE_WARNING_LABEL = "license-review-required";
const LICENCE_WARNING_HEADING = "License Compatibility Warnings";

const DEPENDABOT = "dependabot";
const OWN_BOT = "stirlingbot";
export const AUTO_MERGE_AUTHORS = [DEPENDABOT, OWN_BOT];

export interface Commit {
  /** REST login, so a bot ends in "[bot]". Null when GitHub knows no account for the email. */
  author: string | null;
  committer: string | null;
  verified: boolean;
  isMerge: boolean;
  message: string;
}

export interface ChangedFile {
  filename: string;
  previousFilename?: string;
  /** Missing for binary files and very large diffs. */
  patch?: string;
}

export type CheckState = "passed" | "failed" | "pending";
export type ReviewState = "approved" | "commented" | "none";

export interface AutomatedPullRequest {
  author: string;
  headRefName: string;
  baseRefName: string;
  isDraft: boolean;
  isCrossRepository: boolean;
  isInMergeQueue: boolean;
  mergeable: "MERGEABLE" | "CONFLICTING" | "UNKNOWN";
  labels: string[];
  body: string;
  commits: Commit[];
  files: ChangedFile[];
  ci: CheckState;
  /** CodeRabbit's verdict on the current head; an older commit's does not count. */
  codeRabbit: ReviewState;
  /** Whether this bot already sent the command since the head commit. */
  askedForReview: boolean;
  askedForRecreate: boolean;
}

/** What the rules read from main. */
export interface MainBranch {
  /** Actions that run during PR CI, or whose failure harms nothing. */
  safeActions: ReadonlySet<string>;
  /** File contents by path, for the files of a conflicting PR. */
  files: ReadonlyMap<string, string>;
}

export type Action = "merge" | "request-review" | "recreate" | "close" | "wait" | "hold";

export interface Decision {
  action: Action;
  reason: string;
}

export interface VersionChange {
  /** The dependency's name, where Dependabot gives one. */
  name?: string;
  from: string;
  to: string;
}

const hold = (reason: string): Decision => ({ action: "hold", reason });
const wait = (reason: string): Decision => ({ action: "wait", reason });

const DEPENDENCY_FILES = [
  /(^|\/)package(-lock)?\.json$/,
  /(^|\/)(pyproject\.toml|uv\.lock)$/,
  /(^|\/)Cargo\.(toml|lock)$/,
  /(^|\/)((build|settings)\.gradle|gradle\.properties)$/,
  /(^|\/)Dockerfile[\w.-]*$/,
  /^\.github\/(workflows|actions)\/.+\.ya?ml$/,
];

const LOCK_FILE = /(^|\/)(package-lock\.json|uv\.lock|Cargo\.lock)$/;

interface Source {
  author: string;
  branch: RegExp;
  files: RegExp[];
  /** How to read the version change; absent for generated files that carry none. */
  versions?: (pr: AutomatedPullRequest) => VersionChange[] | null;
}

const SOURCES: Source[] = [
  {
    author: DEPENDABOT,
    branch: /^dependabot\//,
    files: DEPENDENCY_FILES,
    versions: dependabotVersions,
  },
  {
    author: OWN_BOT,
    branch: /^update-frontend-3rd-party-licenses$/,
    files: [/^frontend\/src\/assets\/3rdPartyLicenses\.json$/],
  },
  {
    author: OWN_BOT,
    branch: /^update-backend-3rd-party-licenses$/,
    files: [/^app\/core\/src\/main\/resources\/static\/3rdPartyLicenses\.json$/],
  },
  {
    author: OWN_BOT,
    branch: /^sync-portal-docs$/,
    files: [/^frontend\/src\/editor\/core\/generated\/docsManifest\.json$/],
  },
  {
    author: OWN_BOT,
    branch: /^automation\/docker-version-[\w-]+$/,
    files: [/^(docker|engine)\/(.+\/)?Dockerfile[\w.-]*$/],
    versions: (pr) => toolVersions(pr.files),
  },
  {
    author: OWN_BOT,
    branch: /^automation\/update-gradle$/,
    files: [/^docker\/(.+\/)?Dockerfile[\w.-]*$/, /^gradle\/wrapper\/gradle-wrapper\.properties$/, /^gradlew(\.bat)?$/],
    versions: (pr) => toolVersions(pr.files),
  },
];

const DEPENDENCY_NAME = /^- dependency-name: (.+)$/gm;
const BUMP = /^(?:Bumps|Updates) [`[]?([^\s`\]]+)\S* from `?([^\s`]+?)`? to `?([^\s`]+?)`?\.?$/gm;

// A signature proves the committer; anyone can set the author. GitHub commits for its own bots.
const GITHUB_COMMITTER = "web-flow";

const byBot = (pr: AutomatedPullRequest, commit: Commit) =>
  commit.verified && commit.committer === GITHUB_COMMITTER && commit.author === `${pr.author}[bot]`;

const botMatches = (pr: AutomatedPullRequest, pattern: RegExp) =>
  pr.commits.filter((commit) => byBot(pr, commit)).flatMap(({ message }) => [...message.matchAll(pattern)]);

const dependencyNames = (pr: AutomatedPullRequest) => botMatches(pr, DEPENDENCY_NAME).map((match) => match[1]!.trim());

/**
 * The version changes in Dependabot's own commit message, which its signature covers; the PR's
 * title and body are editable. Null unless every dependency it lists has one.
 */
export function dependabotVersions(pr: AutomatedPullRequest): VersionChange[] | null {
  const changes = botMatches(pr, BUMP).map((match) => ({ name: match[1]!, from: match[2]!, to: match[3]! }));
  const expected = dependencyNames(pr).length;
  return expected > 0 && changes.length >= expected ? changes : null;
}

const TOOL_VERSION = /^[-+](?:ARG \w+=|distributionUrl=\S*\/gradle-|FROM gradle:)(\d[\w.]*)/;

/** The version changes in our own update PRs, read from the diff. Null if the lines do not pair up. */
export function toolVersions(files: ChangedFile[]): VersionChange[] | null {
  const changes: VersionChange[] = [];
  for (const { patch } of files) {
    const versions = (sign: string) =>
      (patch ?? "").split("\n").flatMap((line) => (line.startsWith(sign) ? (TOOL_VERSION.exec(line)?.[1] ?? []) : []));
    const removed = versions("-");
    const added = versions("+");
    if (removed.length !== added.length) return null;
    removed.forEach((from, index) => changes.push({ from, to: added[index]! }));
  }
  return changes.length > 0 ? changes : null;
}

// An image digest: the tag is unchanged, only the build behind it.
const isDigest = (version: string) => /^(?=.*[a-f])[0-9a-f]{7,64}$/.test(version);

const numbers = (version: string) => (/^v?(\d+(?:\.\d+)*)/.exec(version)?.[1] ?? "").split(".").filter(Boolean).map(Number);

/** Whether a change moves the first number, goes backwards, or cannot be read. */
export function needsPerson({ from, to }: VersionChange) {
  if (isDigest(from) && isDigest(to)) return false;
  const [before, after] = [numbers(from), numbers(to)];
  return before.length === 0 || before[0] !== after[0] || !isAtLeast(to, from);
}

function isAtLeast(version: string, minimum: string) {
  const [a, b] = [numbers(version), numbers(minimum)];
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference !== 0) return difference > 0;
  }
  return true;
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const names = (line: string, name: string) => new RegExp(`(?<![\\w./@-])${escapeRegExp(name)}(?![\\w/-])`).test(line);

/** Matches `line` with any version in place of `from`, and any pinned digest. */
function lineWithAnyVersion(line: string, from: string) {
  const pattern = escapeRegExp(line.trim())
    .replaceAll(escapeRegExp(from), "([^\\s\"'@,]+)")
    .replace(/[0-9a-f]{40,64}/g, "[0-9a-f]{40,64}");
  return new RegExp(pattern, "g");
}

/**
 * Whether main already has every version a PR moves to, or newer. Lock files are skipped:
 * their version lines do not name the package.
 */
export function alreadyOnMain(pr: AutomatedPullRequest, main: MainBranch) {
  const changes = dependabotVersions(pr);
  if (changes === null || changes.some(({ from, to }) => isDigest(from) || isDigest(to))) return false;
  return changes.every(({ name, from, to }) => {
    const found = pr.files
      .filter(({ filename }) => !LOCK_FILE.test(filename))
      .flatMap(({ filename, patch }) =>
        (patch ?? "")
          .split("\n")
          .filter((line) => line.startsWith("-") && line.includes(from) && names(line, name!))
          .flatMap((line) => [...(main.files.get(filename) ?? "").matchAll(lineWithAnyVersion(line.slice(1), from))].map((match) => match[1]!)),
      );
    return found.length > 0 && found.every((version) => isAtLeast(version, to));
  });
}

/** Whether a person changed the PR, beyond merging main into it. */
const hasPersonsChange = (pr: AutomatedPullRequest) => pr.commits.some((commit) => !commit.isMerge && !byBot(pr, commit));

const recreate = (pr: AutomatedPullRequest, reason: string): Decision =>
  pr.askedForRecreate ? wait(`${reason}; asked Dependabot to recreate it`) : { action: "recreate", reason };

function decideConflict(pr: AutomatedPullRequest, main: MainBranch): Decision {
  if (pr.author !== DEPENDABOT) return wait("conflicts; its workflow rebuilds it on the next run");
  if (alreadyOnMain(pr, main)) return { action: "close", reason: "main already has this version or newer" };
  if (hasPersonsChange(pr)) return hold("conflicts, and a person's change is on it");
  return recreate(pr, "conflicts with main");
}

export function decide(pr: AutomatedPullRequest, main: MainBranch): Decision {
  const source = SOURCES.find(({ author, branch }) => author === pr.author && branch.test(pr.headRefName));
  if (!source || pr.isCrossRepository || pr.baseRefName !== "main") return hold("not a PR this bot merges");
  if (pr.isDraft) return hold("draft");
  for (const label of [LABELS.onHold, LICENCE_WARNING_LABEL]) {
    if (pr.labels.includes(label)) return hold(`labelled ${label}`);
  }
  // The licence workflow labels a PR only when it opens it, but rewrites the body every time.
  if (pr.body.includes(LICENCE_WARNING_HEADING)) return hold("has licence warnings");

  const outside = pr.files.flatMap(({ filename, previousFilename }) => [filename, previousFilename ?? filename]).find(
    (path) => !source.files.some((allowed) => allowed.test(path)),
  );
  if (pr.files.length === 0 || outside !== undefined) return hold(`changes ${outside ?? "no files"}`);

  if (pr.mergeable === "CONFLICTING") return decideConflict(pr, main);
  if (pr.commits.length === 0 || hasPersonsChange(pr)) return hold("has a commit that is not the bot's own signed one");

  if (source.versions) {
    const versions = source.versions(pr);
    if (versions === null) return hold("cannot read the version change");
    const risky = versions.find(needsPerson);
    if (risky) return hold(`major version: ${risky.from} to ${risky.to}`);
  }
  if (pr.headRefName.startsWith("dependabot/github_actions/")) {
    const untested = dependencyNames(pr).find((name) => !main.safeActions.has(name));
    if (untested) return hold(`PR checks never run ${untested}`);
  }

  // A person's merge commit can hide changes, so the bot needs a clean one-commit PR to approve.
  if (!pr.commits.every((commit) => byBot(pr, commit))) {
    return pr.author === DEPENDABOT ? recreate(pr, "a person merged main into it") : hold("a person merged main into it");
  }

  if (pr.ci === "failed") return hold("CI failed");
  if (pr.ci === "pending") return wait("waiting for CI");
  if (pr.codeRabbit === "commented") return hold("CodeRabbit has not approved it");
  if (pr.codeRabbit === "none") {
    return pr.askedForReview ? wait("waiting for CodeRabbit") : { action: "request-review", reason: "CI passed" };
  }
  if (pr.isInMergeQueue) return wait("in the merge queue");
  if (pr.mergeable === "UNKNOWN") return wait("GitHub is still checking for conflicts");
  return { action: "merge", reason: "CI and CodeRabbit passed" };
}

const USES = /^\s*(?:-\s+)?uses:\s*["']?([^\s"'#]+)/gm;
// A step that only runs on main proves nothing in a PR's CI.
const MAIN_ONLY = /^\s*(?:-\s+)?if:.*github\.ref == 'refs\/heads\/main'/m;
const usesIn = (text: string) =>
  text
    .split(/^(?=\s*- )/m)
    .filter((step) => !MAIN_ONLY.test(step))
    .flatMap((step) => [...step.matchAll(USES)].map((match) => match[1]!));

/** Workflows PR CI never runs whose breakage only delays a report or a label. */
const HARMLESS_WORKFLOWS = ["scorecards.yml", "stale.yml", "manage-label.yml"].map((name) => `.github/workflows/${name}`);

/**
 * The actions a bad update of would show up in PR CI or harm nothing. Follows build.yml through
 * the local workflows and actions it calls.
 *
 * @param files `.github` workflow and action files by repository path
 */
export function safeActions(files: ReadonlyMap<string, string>): Set<string> {
  const reached = new Set<string>();
  const queue = [".github/workflows/build.yml", ...HARMLESS_WORKFLOWS];
  const actions = new Set<string>();
  for (let path = queue.pop(); path !== undefined; path = queue.pop()) {
    const text = files.get(path);
    if (reached.has(path) || text === undefined) continue;
    reached.add(path);
    for (const use of usesIn(text)) {
      if (!use.startsWith("./")) actions.add(use.split("@")[0]!);
      else if (/\.ya?ml$/.test(use)) queue.push(use.slice(2));
      else queue.push(`${use.slice(2).replace(/\/$/, "")}/action.yml`);
    }
  }
  return actions;
}
