import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { GitHubClient } from "./github.ts";
import { labelChanges, type LabelTarget, labelPullRequestsAtHead } from "./pr-labels.ts";

const repo = { owner: "o", repo: "r" };
const HEAD = "head-sha";

const target = (overrides: Partial<LabelTarget> = {}): LabelTarget => ({
  title: "Tidy the viewer",
  baseRef: "main",
  files: [],
  labels: [],
  ...overrides,
});

describe("label changes", () => {
  it("labels by title prefix, with or without a scope", () => {
    assert.deepEqual(labelChanges(target({ title: "fix: crash on open" })).add, ["Bugfix"]);
    assert.deepEqual(labelChanges(target({ title: "feat(crop): overlay pages" })).add, ["enhancement"]);
    assert.deepEqual(labelChanges(target({ title: "build(ci): cache gradle" })).add, ["build", "ci"]);
  });

  it("labels by changed file, old name or new", () => {
    assert.deepEqual(labelChanges(target({ files: ["frontend/src/editor/core/App.tsx"] })).add, ["Front End"]);
    assert.deepEqual(labelChanges(target({ files: ["app/core/src/main/java/A.java"] })).add, ["Java"]);
    assert.deepEqual(labelChanges(target({ files: ["moved.txt", "engine/src/old.py"] })).add, ["engine"]);
    assert.deepEqual(labelChanges(target({ files: ["docker/compose/docker-compose.yml"] })).add, ["Docker"]);
  });

  it("labels PRs into V3", () => {
    assert.deepEqual(labelChanges(target({ baseRef: "V3" })).add, ["v3"]);
  });

  it("removes a label once none of its rules match, and leaves labels it does not own", () => {
    const changes = labelChanges(target({ labels: ["Front End", "Bug", "Documentation"], files: ["README.md"] }));
    assert.deepEqual(changes, { add: [], remove: ["Front End"] });
  });

  it("keeps a label any one of its rules matches", () => {
    assert.deepEqual(labelChanges(target({ title: "Docs (docs): fix typo", labels: ["Documentation"] })), { add: [], remove: [] });
  });
});

function fakeGitHub(pr: { number: number; head: string; title: string; labels: string[]; files: string[] }) {
  const calls: string[] = [];
  const github: GitHubClient = {
    graphql: async <T>(query: string) => {
      if (query.includes("pullRequests(")) return { repository: { pullRequests: { nodes: [{ number: pr.number, headRefOid: pr.head }] } } } as T;
      const labels = { nodes: pr.labels.map((name) => ({ name })) };
      return { repository: { pullRequest: { title: pr.title, baseRefName: "main", labels } } } as T;
    },
    rest: {
      repos: {
        getCollaboratorPermissionLevel: async () => assert.fail("no permission lookups"),
        createCommitStatus: async () => assert.fail("no statuses"),
      },
      issues: {
        createComment: async () => assert.fail("no comments"),
        addLabels: async ({ issue_number, labels }) => calls.push(`label #${issue_number} ${labels.join(",")}`),
        removeLabel: async ({ issue_number, name }) => calls.push(`unlabel #${issue_number} ${name}`),
        listComments: async () => assert.fail("no comment reads"),
        updateComment: async () => assert.fail("no comment edits"),
      },
      pulls: {
        get: async () => assert.fail("no PR reads"),
        update: async () => assert.fail("no closes"),
        listFiles: async ({ page }) => ({ data: page === 1 ? pr.files.map((filename) => ({ filename, additions: 1, deletions: 0 })) : [] }),
      },
    },
  };
  return { github, calls };
}

describe("label pull requests at head", () => {
  const context = { repo, payload: { workflow_run: { head_sha: HEAD, head_branch: "feature" } } };
  const core = { info: () => {} };

  it("adds and removes labels on the PR at the run's commit", async () => {
    const { github, calls } = fakeGitHub({ number: 7, head: HEAD, title: "fix: crash", labels: ["Java"], files: ["frontend/a.ts"] });
    await labelPullRequestsAtHead({ github, context, core });
    assert.deepEqual(calls, ["label #7 Bugfix,Front End", "unlabel #7 Java"]);
  });

  it("leaves a PR alone once its head has moved past the run's commit", async () => {
    const { github, calls } = fakeGitHub({ number: 7, head: "newer", title: "fix: crash", labels: [], files: [] });
    await labelPullRequestsAtHead({ github, context, core });
    assert.deepEqual(calls, []);
  });
});
