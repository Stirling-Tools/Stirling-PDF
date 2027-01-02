import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

import autoMerge, { type AutoMergeClient, codeRabbitReview, MAX_FILES, MAX_PER_RUN, type PullNode } from "./auto-merge.ts";
import type { Core } from "./github.ts";

const HEAD = "head";
const root = mkdtempSync(join(tmpdir(), "auto-merge-"));
mkdirSync(join(root, ".github/workflows"), { recursive: true });
mkdirSync(join(root, ".github/actions"));
writeFileSync(join(root, ".github/workflows/build.yml"), "jobs: {}\n");
after(() => rmSync(root, { recursive: true }));

const review = (login: string, state: string, oid = HEAD) => ({
  id: `${login}-${oid}`,
  state,
  author: { login, __typename: login === "coderabbitai" ? "Bot" : "User" },
  commit: { oid },
});

function pull(number: number, overrides: Partial<PullNode> = {}): PullNode {
  return {
    id: `PR_${number}`,
    number,
    title: "bump ws",
    body: "",
    url: "https://example.test",
    state: "OPEN",
    isDraft: false,
    isCrossRepository: false,
    isInMergeQueue: false,
    mergeable: "MERGEABLE",
    baseRefName: "main",
    headRefName: "dependabot/npm_and_yarn/ws",
    headRefOid: HEAD,
    author: { login: "dependabot" },
    labels: { nodes: [] },
    commits: { nodes: [{ commit: { committedDate: "2027-01-01T00:00:00Z" } }] },
    latestOpinionatedReviews: { nodes: [] },
    reviews: { nodes: [review("coderabbitai", "APPROVED")] },
    comments: { nodes: [] },
    ...overrides,
  };
}

interface Options {
  live?: boolean;
  conclusion?: string;
  failOn?: string;
  checkApp?: string;
  /** The head by the time an approval lands, if someone pushed meanwhile. */
  pushed?: string;
  files?: number;
  commits?: number;
}

async function run(pulls: PullNode[], { live = true, conclusion = "success", failOn, checkApp = "github-actions", pushed, files = 1, commits = 1 }: Options = {}) {
  const writes: string[] = [];
  const failed: string[] = [];
  const compared: string[] = [];
  const github: AutoMergeClient = {
    async graphql<T>(query: string, variables: Record<string, unknown>) {
      if (query.startsWith("mutation")) {
        const name = /\{\s*(\w+)\(/.exec(query)![1]!;
        writes.push([name, variables.id ?? variables.review, variables.body].filter(Boolean).join(" "));
        if (name === failOn) throw new Error("refused");
        const headRefOid = pushed ?? variables.head;
        return { addPullRequestReview: { pullRequestReview: { id: "new-review", pullRequest: { headRefOid } } } } as T;
      }
      if (query.includes("pullRequests(")) {
        const nodes = pulls.map(({ number, author, latestOpinionatedReviews }) => ({
          number,
          author: { login: author!.login, __typename: author!.login === "dependabot" ? "Bot" : "User" },
          latestOpinionatedReviews,
        }));
        return { viewer: { login: "merge-bot" }, repository: { pullRequests: { pageInfo: { hasNextPage: false, endCursor: "" }, nodes } } } as T;
      }
      return { viewer: { login: "merge-bot" }, repository: { pullRequest: pulls.find(({ number }) => number === variables.number) } } as T;
    },
    rest: {
      checks: { listForRef: async () => ({ data: { check_runs: [{ status: "completed", conclusion, app: { slug: checkApp } }] } }) },
      repos: {
        getContent: async () => ({ data: "" }),
        compareCommitsWithBasehead: async ({ basehead }) => {
          compared.push(basehead);
          return {
            data: {
              total_commits: commits,
              commits: [
                {
                  author: { login: "dependabot[bot]" },
                  committer: { login: "web-flow" },
                  parents: [{}],
                  commit: { message: "Bumps [ws](x) from 8.23.1 to 8.23.4.\n- dependency-name: ws\n", verification: { verified: true } },
                },
              ],
              files: Array.from({ length: files }, () => ({ filename: "package-lock.json" })),
            },
          };
        },
      },
    },
  };
  const summary: Core["summary"] = { addHeading: () => summary, addRaw: () => summary, addTable: () => summary, write: async () => summary };
  const core: Core = { info() {}, warning() {}, error() {}, setFailed: (message) => failed.push(message), summary };
  await autoMerge({ github, context: { repo: { owner: "o", repo: "r" } }, core, live, root });
  return { writes, failed, compared };
}

describe("autoMerge", () => {
  it("approves, then queues", async () => {
    assert.deepEqual((await run([pull(1)])).writes, ["addPullRequestReview PR_1", "enqueuePullRequest PR_1"]);
  });

  it("changes nothing in a dry run", async () => {
    assert.deepEqual((await run([pull(1), pull(2, { mergeable: "CONFLICTING" })], { live: false })).writes, []);
  });

  it("does not approve the same commit twice", async () => {
    const reviews = { nodes: [review("coderabbitai", "APPROVED"), review("merge-bot", "APPROVED")] };
    assert.deepEqual((await run([pull(1, { reviews })])).writes, ["enqueuePullRequest PR_1"]);
  });

  it("takes back an approval of an older commit, or of a PR it now holds", async () => {
    const older = { nodes: [review("merge-bot", "APPROVED", "old"), review("coderabbitai", "COMMENTED")] };
    assert.deepEqual((await run([pull(1, { reviews: older })])).writes, ["dismissPullRequestReview merge-bot-old"]);
    const held = { nodes: [review("coderabbitai", "APPROVED"), review("merge-bot", "APPROVED")] };
    assert.deepEqual((await run([pull(1, { reviews: held })], { conclusion: "failure" })).writes, ["dismissPullRequestReview merge-bot-head"]);
  });

  it("asks for a review once per commit", async () => {
    const reviews = { nodes: [] };
    const comment = (createdAt: string) => ({ nodes: [{ body: "@coderabbitai review", createdAt, author: { login: "merge-bot" }, editor: null }] });
    const asks = ["addComment PR_1 @coderabbitai review"];
    assert.deepEqual((await run([pull(1, { reviews })])).writes, asks);
    assert.deepEqual((await run([pull(1, { reviews, comments: comment("2027-01-02T00:00:00Z") })])).writes, []);
    assert.deepEqual((await run([pull(1, { reviews, comments: comment("2026-12-31T00:00:00Z") })])).writes, asks);
  });

  it("stops at the limit for one run", async () => {
    const { writes } = await run(Array.from({ length: MAX_PER_RUN.merge! + 2 }, (_, index) => pull(index + 1)));
    assert.equal(writes.filter((write) => write.startsWith("enqueue")).length, MAX_PER_RUN.merge);
  });

  it("ignores a required check from another app", async () => {
    assert.deepEqual((await run([pull(1)], { checkApp: "someone-else" })).writes, []);
  });

  it("reads the changes of the commit it approves", async () => {
    assert.deepEqual((await run([pull(1)])).compared, [`main...${HEAD}`]);
  });

  it("holds a PR whose changes GitHub lists only in part", async () => {
    assert.deepEqual((await run([pull(1)], { files: MAX_FILES })).writes, []);
    assert.deepEqual((await run([pull(1)], { commits: 2 })).writes, []);
  });

  it("carries on after one PR fails, and fails the run", async () => {
    const { writes, failed } = await run([pull(1), pull(2)], { failOn: "enqueuePullRequest" });
    assert.ok(writes.includes("enqueuePullRequest PR_2"));
    assert.deepEqual(failed, ["2 PR(s) could not be handled."]);
  });
});

describe("second approval", () => {
  const opinion = (login: string, state = "APPROVED") => ({ id: `${login}-${SHA}`, state, author: { login }, commit: { oid: HEAD } });
  const rating = (level: string) => ({
    nodes: [
      {
        body: `<!-- This is an auto-generated comment: summarize by coderabbit.ai -->\n**Merge Risk:** **${level}** · up to \`${SHA}\``,
        createdAt: "2027-01-01T00:00:00Z",
        author: { login: "coderabbitai" },
        editor: null,
      },
    ],
  });
  const SHA = "abcde12345";
  const person = (overrides: Partial<PullNode> = {}) =>
    pull(1, {
      author: { login: "reecebrowne" },
      headRefName: "feature",
      headRefOid: SHA,
      reviews: { nodes: [] },
      latestOpinionatedReviews: { nodes: [opinion("ConnorYoh")] },
      comments: rating("Low"),
      ...overrides,
    });

  it("approves a low-risk PR but leaves merging to a person", async () => {
    assert.deepEqual((await run([person()])).writes, ["addPullRequestReview PR_1"]);
  });

  it("takes its approval back at once if someone pushed meanwhile", async () => {
    const { writes, failed } = await run([person()], { pushed: "newer" });
    assert.deepEqual(writes, ["addPullRequestReview PR_1", "dismissPullRequestReview new-review"]);
    assert.equal(failed.length, 1);
  });

  it("leaves a PR too large to check to people", async () => {
    assert.deepEqual((await run([person()], { files: MAX_FILES })).writes, []);
  });

  it("finds its own approval behind 100 newer reviews", async () => {
    const latestOpinionatedReviews = { nodes: [opinion("ConnorYoh"), opinion("merge-bot")] };
    assert.deepEqual((await run([person({ latestOpinionatedReviews, comments: rating("High") })])).writes, [`dismissPullRequestReview merge-bot-${SHA}`]);
  });

  it("leaves a PR only CodeRabbit approved alone", async () => {
    assert.deepEqual((await run([person({ latestOpinionatedReviews: { nodes: [opinion("coderabbitai")] } })])).writes, []);
  });

  it("takes its approval back when the risk goes up", async () => {
    const reviews = { nodes: [review("merge-bot", "APPROVED", SHA)] };
    assert.deepEqual((await run([person({ reviews, comments: rating("High") })])).writes, [`dismissPullRequestReview merge-bot-${SHA}`]);
  });

  it("takes its approval back when the person's is gone", async () => {
    const reviews = { nodes: [review("merge-bot", "APPROVED", SHA)] };
    const latestOpinionatedReviews = { nodes: [opinion("merge-bot")] };
    assert.deepEqual((await run([person({ reviews, latestOpinionatedReviews })])).writes, [`dismissPullRequestReview merge-bot-${SHA}`]);
  });
});

describe("codeRabbitReview", () => {
  it("counts only its latest review of the current commit", () => {
    assert.equal(codeRabbitReview([review("coderabbitai", "APPROVED", "old")], HEAD), "none");
    assert.equal(codeRabbitReview([review("maintainer", "APPROVED")], HEAD), "none");
    assert.equal(codeRabbitReview([review("coderabbitai", "APPROVED"), review("coderabbitai", "CHANGES_REQUESTED")], HEAD), "commented");
    assert.equal(codeRabbitReview([review("coderabbitai", "COMMENTED"), review("coderabbitai", "APPROVED")], HEAD), "approved");
  });
});
