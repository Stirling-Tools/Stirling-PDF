import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { alreadyOnMain, type AutomatedPullRequest, type Commit, decide, type MainBranch, needsPerson, safeActions, toolVersions } from "./auto-merge-rules.ts";

const BUILD = ".github/workflows/build.yml";

function bump(name: string, from: string, to: string, extra: Partial<Commit> = {}): Commit {
  const message = `build(deps): bump ${name}\n\nBumps [${name}](https://github.com/x/y) from ${from} to ${to}.\n\n---\nupdated-dependencies:\n- dependency-name: ${name}\n  dependency-version: ${to}\n...`;
  return { author: "dependabot[bot]", committer: "web-flow", verified: true, isMerge: false, message, ...extra };
}

const MERGE_OF_MAIN: Commit = { author: "maintainer", committer: "web-flow", verified: true, isMerge: true, message: "Merge branch 'main'" };

function pullRequest(overrides: Partial<AutomatedPullRequest> = {}): AutomatedPullRequest {
  return {
    author: "dependabot",
    headRefName: "dependabot/npm_and_yarn/frontend/ws-8.23.4",
    baseRefName: "main",
    isDraft: false,
    isCrossRepository: false,
    isInMergeQueue: false,
    mergeable: "MERGEABLE",
    labels: [],
    body: "",
    commits: [bump("ws", "8.23.1", "8.23.4")],
    files: [{ filename: "frontend/package-lock.json" }],
    ci: "passed",
    codeRabbit: "approved",
    askedForReview: false,
    askedForRecreate: false,
    ...overrides,
  };
}

const main = (files: Record<string, string> = {}, actions: string[] = []): MainBranch => ({
  safeActions: new Set(actions),
  files: new Map(Object.entries(files)),
});
const actionFor = (overrides: Partial<AutomatedPullRequest>, branch = main()) => decide(pullRequest(overrides), branch).action;

describe("who and what", () => {
  it("merges a small Dependabot bump once CI and CodeRabbit pass", () => assert.equal(actionFor({}), "merge"));

  for (const [name, overrides] of Object.entries<Partial<AutomatedPullRequest>>({
    "a person's PR": { author: "maintainer" },
    "a fork's PR": { isCrossRepository: true },
    "another base branch": { baseRefName: "saas-prod" },
    "a draft": { isDraft: true },
    "an on-hold PR": { labels: ["on-hold"] },
    "a code file": { files: [{ filename: "app/core/src/Main.java" }] },
    "a code file renamed to a lock file": { files: [{ filename: "x/uv.lock", previousFilename: "app/Main.java" }] },
    "a commit by a person": { commits: [bump("ws", "8.23.1", "8.23.4"), { ...MERGE_OF_MAIN, isMerge: false }] },
    "an unsigned commit in the bot's name": { commits: [bump("ws", "8.23.1", "8.23.4", { verified: false })] },
    "a person's signed commit in the bot's name": { commits: [bump("ws", "8.23.1", "8.23.4", { committer: "maintainer" })] },
  })) {
    it(`holds ${name}`, () => assert.equal(actionFor(overrides), "hold"));
  }

  it("has a merge of main redone by Dependabot", () => {
    const commits = [bump("ws", "8.23.1", "8.23.4"), MERGE_OF_MAIN];
    assert.equal(actionFor({ commits }), "recreate");
    assert.equal(actionFor({ commits, askedForRecreate: true }), "wait");
  });
});

describe("CI and CodeRabbit", () => {
  it("needs both", () => {
    assert.equal(actionFor({ ci: "failed" }), "hold");
    assert.equal(actionFor({ ci: "pending" }), "wait");
    assert.equal(actionFor({ codeRabbit: "commented" }), "hold");
    assert.equal(actionFor({ codeRabbit: "none" }), "request-review");
    assert.equal(actionFor({ codeRabbit: "none", askedForReview: true }), "wait");
  });

  it("does not ask for a review before CI passes", () => assert.equal(actionFor({ ci: "pending", codeRabbit: "none" }), "wait"));
  it("leaves a queued PR alone", () => assert.equal(actionFor({ isInMergeQueue: true }), "wait"));
  it("waits while GitHub works out conflicts", () => assert.equal(actionFor({ mergeable: "UNKNOWN" }), "wait"));
});

describe("versions", () => {
  for (const [from, to, held] of [
    ["8.23.1", "8.23.4", false],
    ["1.53.3", "1.55.0", false],
    ["0.6.1", "0.101.0", false],
    ["33.7.2-jre", "33.8.0-jre", false],
    ["fe81560", "541f4bc", false],
    ["7.53.0", "8.20.1", true],
    ["0.62.2", "1.0.0", true],
    ["24", "26", true],
    ["8.23.4", "8.23.1", true],
    ["noble", "questing", true],
  ] as const) {
    it(`${held ? "holds" : "allows"} ${from} to ${to}`, () => assert.equal(needsPerson({ from, to }), held));
  }

  it("holds a group with one major bump", () => {
    const message = "Updates `a` from 1.0.0 to 1.1.0\nUpdates `b` from 1.0.0 to 2.0.0\n- dependency-name: a\n- dependency-name: b\n";
    assert.equal(actionFor({ commits: [bump("a", "1", "1", { message })] }), "hold");
  });

  it("holds a dependency whose change it cannot read", () => {
    const message = "Updates the requirements on [pypdf](https://x) to permit the latest version.\n- dependency-name: pypdf\n";
    assert.equal(actionFor({ commits: [bump("a", "1", "1", { message })] }), "hold");
  });

  it("reads our own update PRs from the diff", () => {
    const patch = "-ARG NODE_MAJOR_VERSION=24\n+ARG NODE_MAJOR_VERSION=26";
    assert.deepEqual(toolVersions([{ filename: "docker/embedded/Dockerfile", patch }]), [{ from: "24", to: "26" }]);
    assert.equal(toolVersions([{ filename: "docker/embedded/Dockerfile", patch: "+ARG NODE_MAJOR_VERSION=26" }]), null);
  });
});

describe("our own PRs", () => {
  const own = (headRefName: string, filename: string, patch?: string): Partial<AutomatedPullRequest> => ({
    author: "stirlingbot",
    headRefName,
    commits: [{ author: "stirlingbot[bot]", committer: "web-flow", verified: true, isMerge: false, message: "update" }],
    files: [{ filename, patch }],
  });
  const licences = own("update-frontend-3rd-party-licenses", "frontend/src/assets/3rdPartyLicenses.json");
  const qpdf = (to: string) => own("automation/docker-version-qpdf", "docker/base/Dockerfile", `-ARG QPDF_VERSION=12.4.2\n+ARG QPDF_VERSION=${to}`);

  it("merges licence updates unless one carries a warning", () => {
    assert.equal(actionFor(licences), "merge");
    assert.equal(actionFor({ ...licences, labels: ["license-review-required"] }), "hold");
    assert.equal(actionFor({ ...licences, body: "## ⚠️ License Compatibility Warnings" }), "hold");
  });
  it("merges minor tool updates only", () => {
    assert.equal(actionFor(qpdf("12.4.4")), "merge");
    assert.equal(actionFor(qpdf("13.0.0")), "hold");
  });
  it("leaves a new wrapper jar, which nobody can read, to a person", () => {
    const wrapper = (file: string) => own("automation/update-gradle", `gradle/wrapper/${file}`, "-distributionUrl=x/gradle-9.7.1-bin\n+distributionUrl=x/gradle-9.9.4-bin");
    assert.equal(actionFor(wrapper("gradle-wrapper.properties")), "merge");
    assert.equal(actionFor(wrapper("gradle-wrapper.jar")), "hold");
  });
  it("holds translations", () => assert.equal(actionFor(own("sync_readme_v2", "frontend/public/locales/de-DE/translation.toml")), "hold"));
  it("waits for its workflow to rebuild a conflicting one", () => assert.equal(actionFor({ ...licences, mergeable: "CONFLICTING" }), "wait"));
});

describe("GitHub Actions updates", () => {
  const update = (name: string): Partial<AutomatedPullRequest> => ({
    headRefName: `dependabot/github_actions/${name}-1.1.0`,
    commits: [bump(name, "1.0.0", "1.1.0")],
    files: [{ filename: BUILD }],
  });
  const actions = safeActions(
    new Map([
      [BUILD, "jobs:\n  a:\n    uses: ./.github/workflows/tests.yml\n"],
      [".github/workflows/tests.yml", "      - uses: ./.github/actions/java\n      - name: x\n        uses: actions/checkout@abc # v1\n      - if: ${{ github.ref == 'refs/heads/main' }}\n        uses: digicert/ssm-code-signing@abc\n      - uses: Swatinem/rust-cache@abc\n        with:\n          save-if: ${{ github.ref == 'refs/heads/main' }}\n"],
      [".github/actions/java/action.yml", "    - uses: actions/setup-java@abc\n"],
      [".github/workflows/scorecards.yml", "      - uses: ossf/scorecard-action@abc\n"],
      [".github/workflows/multiOSReleases.yml", "      - uses: softprops/action-gh-release@abc\n"],
    ]),
  );

  it("counts what build.yml reaches, and harmless workflows", () => {
    assert.deepEqual([...actions].sort(), ["Swatinem/rust-cache", "actions/checkout", "actions/setup-java", "ossf/scorecard-action"]);
  });
  it("holds an action only a release runs", () => {
    assert.equal(decide(pullRequest(update("actions/checkout")), { safeActions: actions, files: new Map() }).action, "merge");
    assert.equal(decide(pullRequest(update("softprops/action-gh-release")), { safeActions: actions, files: new Map() }).action, "hold");
  });
});

describe("conflicts", () => {
  const SHA = "a1".repeat(32);
  const from = (version: string, sha = SHA) => `FROM gradle:${version}-jdk25@sha256:${sha} AS build`;
  const conflicting = (commits = [bump("gradle", "9.7.1-jdk25", "9.8.1-jdk25")]): Partial<AutomatedPullRequest> => ({
    mergeable: "CONFLICTING",
    headRefName: "dependabot/docker/docker/backend/gradle-1",
    commits,
    files: [{ filename: "docker/backend/Dockerfile", patch: `-${from("9.7.1")}\n+${from("9.8.1")}` }],
  });
  const on = (version: string) => main({ "docker/backend/Dockerfile": `# x\n${from(version, "b2".repeat(32))}\n` });

  it("closes one main has overtaken", () => {
    assert.equal(actionFor(conflicting(), on("9.9.2")), "close");
    assert.equal(actionFor(conflicting(), on("9.8.1")), "close");
  });
  it("recreates one still needed, once", () => {
    assert.equal(actionFor(conflicting(), on("9.7.2")), "recreate");
    assert.equal(actionFor({ ...conflicting(), askedForRecreate: true }, on("9.7.2")), "wait");
  });
  it("recreates over a merge of main but not over a person's change", () => {
    const commit = bump("gradle", "9.7.1-jdk25", "9.8.1-jdk25");
    assert.equal(actionFor(conflicting([commit, MERGE_OF_MAIN]), on("9.7.1")), "recreate");
    assert.equal(actionFor(conflicting([commit, { ...MERGE_OF_MAIN, isMerge: false }]), on("9.7.1")), "hold");
  });
  it("does not mistake one dependency's version for another's", () => {
    const message = "Updates `a` from 1.0.0 to 1.1.0\nUpdates `b` from 1.0.0 to 1.0.1\n- dependency-name: a\n- dependency-name: b\n";
    const pr = pullRequest({ commits: [bump("a", "1", "1", { message })], files: [{ filename: "package.json", patch: '-    "a": "1.0.0",' }] });
    assert.equal(alreadyOnMain(pr, main({ "package.json": '    "a": "1.1.0",' })), false);
  });
  it("does not guess from a lock file", () => {
    const pr = pullRequest({ files: [{ filename: "frontend/package-lock.json", patch: '-      "version": "8.23.1",' }] });
    assert.equal(alreadyOnMain(pr, main({ "frontend/package-lock.json": '      "version": "9.0.0",' })), false);
  });
});
