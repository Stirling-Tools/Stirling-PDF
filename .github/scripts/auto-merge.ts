// Approves and queues automated PRs, and gives people's low-risk PRs their second approval.
// The rules are in auto-merge-rules.ts and second-approval-rules.ts.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import {
  type Action,
  AUTO_MERGE_AUTHORS,
  type AutomatedPullRequest,
  type CheckState,
  type Commit,
  decide,
  type MainBranch,
  REQUIRED_CHECK,
  type ReviewState,
  safeActions,
} from "./auto-merge-rules.ts";
import { type Core, isNotFound, type Repo } from "./github.ts";
import { approvedByTeam, decideSecondApproval, mergeRisk } from "./second-approval-rules.ts";

const CODERABBIT = "coderabbitai";
// Commands must be the whole comment, so a repeat is spotted by its text and time.
const REVIEW_COMMAND = "@coderabbitai review";
const RECREATE_COMMAND = "@dependabot recreate";

type BotAction = Action | "approve";

interface BotDecision {
  action: BotAction;
  reason: string;
}

/** Limits for one run: a bad rule stays small, and CodeRabbit's hourly allowance is left for people. */
export const MAX_PER_RUN: Partial<Record<BotAction, number>> = { merge: 5, close: 5, recreate: 5, "request-review": 3 };

/** The parts of github-script's `github` client this script calls. */
export interface AutoMergeClient {
  graphql<T>(query: string, variables: Record<string, unknown>): Promise<T>;
  rest: {
    checks: {
      listForRef(params: Repo & { ref: string; check_name: string; filter: "latest" }): Promise<{
        data: { check_runs: { status: string; conclusion: string | null; app: { slug?: string } | null }[] };
      }>;
    };
    repos: {
      compareCommitsWithBasehead(params: Repo & { basehead: string }): Promise<{
        data: {
          total_commits: number;
          commits: {
            author: { login?: string } | null;
            committer: { login?: string } | null;
            parents: unknown[];
            commit: { message: string; verification?: { verified: boolean } };
          }[];
          files?: { filename: string; previous_filename?: string; patch?: string }[];
        };
      }>;
      getContent(params: Repo & { path: string; ref: string; mediaType: { format: "raw" } }): Promise<{ data: unknown }>;
    };
  };
}

const OPEN_PULLS_QUERY = `
  query($owner: String!, $repo: String!, $cursor: String) {
    viewer { login }
    repository(owner: $owner, name: $repo) {
      pullRequests(states: OPEN, first: 100, after: $cursor, orderBy: { field: CREATED_AT, direction: DESC }) {
        pageInfo { hasNextPage endCursor }
        nodes {
          number author { login __typename }
          latestOpinionatedReviews(first: 50) { nodes { state author { login } } }
        }
      }
    }
  }`;

const PULL_QUERY = `
  query($owner: String!, $repo: String!, $number: Int!) {
    viewer { login }
    repository(owner: $owner, name: $repo) {
      pullRequest(number: $number) {
        id number title body url state isDraft isCrossRepository isInMergeQueue mergeable
        baseRefName headRefName headRefOid
        author { login }
        labels(first: 50) { nodes { name } }
        commits(last: 1) { nodes { commit { committedDate } } }
        latestOpinionatedReviews(first: 100) { nodes { id state author { login } commit { oid } } }
        reviews(last: 100) { nodes { id state author { login __typename } commit { oid } } }
        comments(last: 100) { nodes { body createdAt author { login } editor { login } } }
      }
    }
  }`;

const APPROVE = `mutation($id: ID!, $head: GitObjectID!) {
  addPullRequestReview(input: { pullRequestId: $id, commitOID: $head, event: APPROVE }) { pullRequestReview { id pullRequest { headRefOid } } }
}`;
// expectedHeadOid refuses a commit pushed since the rules ran.
const ENQUEUE = `mutation($id: ID!, $head: GitObjectID!) {
  enqueuePullRequest(input: { pullRequestId: $id, expectedHeadOid: $head }) { clientMutationId }
}`;
const DISMISS_MESSAGE = "This PR no longer meets the auto-approval rules.";
const DISMISS = `mutation($review: ID!, $message: String!) {
  dismissPullRequestReview(input: { pullRequestReviewId: $review, message: $message }) { clientMutationId }
}`;
const COMMENT = `mutation($id: ID!, $body: String!) {
  addComment(input: { subjectId: $id, body: $body }) { clientMutationId }
}`;
const CLOSE = `mutation($id: ID!) { closePullRequest(input: { pullRequestId: $id }) { clientMutationId } }`;

interface Approval {
  id: string;
  state: string;
  author: { login: string } | null;
  commit: { oid: string } | null;
}

interface ReviewNode extends Approval {
  author: { login: string; __typename: string } | null;
}

export interface PullNode {
  id: string;
  number: number;
  title: string;
  body: string;
  url: string;
  state: "OPEN" | "CLOSED" | "MERGED";
  isDraft: boolean;
  isCrossRepository: boolean;
  isInMergeQueue: boolean;
  mergeable: AutomatedPullRequest["mergeable"];
  baseRefName: string;
  headRefName: string;
  headRefOid: string;
  author: { login: string } | null;
  labels: { nodes: { name: string }[] };
  commits: { nodes: { commit: { committedDate: string } }[] };
  latestOpinionatedReviews: { nodes: Approval[] };
  reviews: { nodes: ReviewNode[] };
  comments: { nodes: { body: string; createdAt: string; author: { login: string } | null; editor: { login: string } | null }[] };
}

// The API returns an app's own login with "[bot]" in `viewer` and without it in `author`.
const plainLogin = (login: string) => login.replace(/\[bot\]$/, "");

interface OpenPull {
  number: number;
  author: { login: string; __typename: string } | null;
  latestOpinionatedReviews: { nodes: { state: string; author: { login: string } | null }[] };
}

const isAutomated = ({ author }: OpenPull) => author?.__typename === "Bot" && AUTO_MERGE_AUTHORS.includes(author.login);

/** The open PRs worth a closer look: automated ones, and people's that the team or this bot has approved. */
async function openPulls(github: AutoMergeClient, repo: Repo) {
  const found: { number: number; automated: boolean }[] = [];
  let cursor: string | null = null;
  do {
    type Page = {
      viewer: { login: string };
      repository: { pullRequests: { pageInfo: { hasNextPage: boolean; endCursor: string }; nodes: OpenPull[] } };
    };
    const page: Page = await github.graphql<Page>(OPEN_PULLS_QUERY, { ...repo, cursor });
    const { nodes, pageInfo } = page.repository.pullRequests;
    const me = plainLogin(page.viewer.login);
    for (const pull of nodes) {
      const approved = pull.latestOpinionatedReviews.nodes.some(({ state, author }) => {
        const login = author?.login ?? "";
        return approvedByTeam({ login, state }) || (login === me && state === "APPROVED");
      });
      const automated = isAutomated(pull);
      if (automated || approved) found.push({ number: pull.number, automated });
    }
    cursor = pageInfo.hasNextPage ? pageInfo.endCursor : null;
  } while (cursor !== null);
  return found;
}

async function requiredCheck(github: AutoMergeClient, repo: Repo, ref: string): Promise<CheckState> {
  const { data } = await github.rest.checks.listForRef({ ...repo, ref, check_name: REQUIRED_CHECK, filter: "latest" });
  const runs = data.check_runs.filter(({ app }) => app?.slug === "github-actions");
  if (runs.length === 0 || runs.some(({ status }) => status !== "completed")) return "pending";
  return runs.every(({ conclusion }) => conclusion === "success") ? "passed" : "failed";
}

/** CodeRabbit's latest verdict on `head`. */
export function codeRabbitReview(reviews: ReviewNode[], head: string): ReviewState {
  const latest = reviews.findLast(
    ({ author, commit, state }) =>
      author?.__typename === "Bot" && author.login === CODERABBIT && commit?.oid === head && state !== "PENDING" && state !== "DISMISSED",
  );
  if (!latest) return "none";
  return latest.state === "APPROVED" ? "approved" : "commented";
}

type Comparison = Awaited<ReturnType<AutoMergeClient["rest"]["repos"]["compareCommitsWithBasehead"]>>["data"];

const asCommit = ({ author, committer, parents, commit }: Comparison["commits"][number]): Commit => ({
  author: author?.login ?? null,
  committer: committer?.login ?? null,
  verified: commit.verification?.verified ?? false,
  isMerge: parents.length > 1,
  message: commit.message,
});

async function fetchPull(github: AutoMergeClient, repo: Repo, number: number) {
  const { viewer, repository } = await github.graphql<{ viewer: { login: string }; repository: { pullRequest: PullNode } }>(PULL_QUERY, {
    ...repo,
    number,
  });
  const node = repository.pullRequest;
  const me = plainLogin(viewer.login);
  // `reviews` is cut off at 100, so an older approval may only be among the latest opinions.
  const mine = [...node.reviews.nodes, ...node.latestOpinionatedReviews.nodes].filter(({ author, state }) => author?.login === me && state === "APPROVED");
  const approvals = [...new Map(mine.map((review) => [review.id, review])).values()];
  return { node, me, approvals };
}

/** GitHub's limit on the files of one comparison. */
export const MAX_FILES = 300;
const TOO_LARGE: BotDecision = { action: "hold", reason: "too large to check" };

/** What `head` changes, or null if GitHub cut the list short. By commit, as a PR's own lists move with a push. */
async function changesAt(github: AutoMergeClient, repo: Repo, head: string) {
  const { data } = await github.rest.repos.compareCommitsWithBasehead({ ...repo, basehead: `main...${head}` });
  const files = data.files ?? [];
  return files.length >= MAX_FILES || data.commits.length < data.total_commits ? null : { commits: data.commits, files };
}

async function decideAutomated(github: AutoMergeClient, repo: Repo, node: PullNode, me: string, main: Omit<MainBranch, "files">) {
  const [changes, ci] = await Promise.all([changesAt(github, repo, node.headRefOid), requiredCheck(github, repo, node.headRefOid)]);
  if (changes === null) return TOO_LARGE;
  const headTime = Date.parse(node.commits.nodes[0]?.commit.committedDate ?? "");
  const asked = (command: string) =>
    node.comments.nodes.some(({ author, body, createdAt }) => author?.login === me && body.trim() === command && Date.parse(createdAt) > headTime);

  const pr: AutomatedPullRequest = {
    author: node.author?.login ?? "",
    headRefName: node.headRefName,
    baseRefName: node.baseRefName,
    isDraft: node.isDraft,
    isCrossRepository: node.isCrossRepository,
    isInMergeQueue: node.isInMergeQueue,
    mergeable: node.mergeable,
    labels: node.labels.nodes.map(({ name }) => name),
    body: node.body,
    commits: changes.commits.map(asCommit),
    files: changes.files.map(({ filename, previous_filename, patch }) => ({ filename, previousFilename: previous_filename, patch })),
    ci,
    codeRabbit: codeRabbitReview(node.reviews.nodes, node.headRefOid),
    askedForReview: asked(REVIEW_COMMAND),
    askedForRecreate: asked(RECREATE_COMMAND),
  };
  const conflictingFiles = pr.mergeable === "CONFLICTING" ? pr.files.map(({ filename }) => filename) : [];
  return decide(pr, { ...main, files: await filesOnMain(github, repo, conflictingFiles) });
}

async function decidePeoples(github: AutoMergeClient, repo: Repo, node: PullNode) {
  const [changes, ci] = await Promise.all([changesAt(github, repo, node.headRefOid), requiredCheck(github, repo, node.headRefOid)]);
  if (changes === null) return TOO_LARGE;
  return decideSecondApproval({
    author: node.author?.login ?? "",
    baseRefName: node.baseRefName,
    isDraft: node.isDraft,
    labels: node.labels.nodes.map(({ name }) => name),
    paths: changes.files.flatMap(({ filename, previous_filename }) => [filename, previous_filename ?? filename]),
    ci,
    opinions: node.latestOpinionatedReviews.nodes.map(({ author, state, commit }) => ({
      login: author?.login ?? "",
      state,
      onHead: commit?.oid === node.headRefOid,
    })),
    risk: mergeRisk(node.comments.nodes, node.headRefOid),
  });
}

async function filesOnMain(github: AutoMergeClient, repo: Repo, paths: string[]) {
  const files = new Map<string, string>();
  for (const path of paths) {
    try {
      const { data } = await github.rest.repos.getContent({ ...repo, path, ref: "main", mediaType: { format: "raw" } });
      if (typeof data === "string") files.set(path, data);
    } catch (error) {
      if (!isNotFound(error)) throw error;
    }
  }
  return files;
}

/** The workflow and action files of a checkout, by repository path. */
export function readGitHubFolder(root: string) {
  const files = new Map<string, string>();
  for (const folder of [".github/workflows", ".github/actions"]) {
    for (const entry of readdirSync(join(root, folder), { recursive: true, encoding: "utf8" })) {
      const path = `${folder}/${entry.replaceAll("\\", "/")}`;
      if (/\.ya?ml$/.test(path)) files.set(path, readFileSync(join(root, path), "utf8"));
    }
  }
  return files;
}

async function apply(github: AutoMergeClient, { id, headRefOid: head }: PullNode, approvals: Approval[], { action, reason }: BotDecision) {
  const approve = async () => {
    if (approvals.some(({ commit }) => commit?.oid === head)) return;
    type Approved = { addPullRequestReview: { pullRequestReview: { id: string; pullRequest: { headRefOid: string } } } };
    const { pullRequestReview: review } = (await github.graphql<Approved>(APPROVE, { id, head })).addPullRequestReview;
    if (review.pullRequest.headRefOid === head) return;
    await github.graphql(DISMISS, { review: review.id, message: DISMISS_MESSAGE });
    throw new Error("changed while it was being approved");
  };
  switch (action) {
    case "approve":
      await approve();
      break;
    case "merge":
      await approve();
      await github.graphql(ENQUEUE, { id, head });
      break;
    case "request-review":
      await github.graphql(COMMENT, { id, body: REVIEW_COMMAND });
      break;
    case "recreate":
      await github.graphql(COMMENT, { id, body: RECREATE_COMMAND });
      break;
    case "close":
      await github.graphql(COMMENT, { id, body: `Closing: ${reason}.` });
      await github.graphql(CLOSE, { id });
      break;
  }
}

/** Main keeps approvals after a push, so this bot takes its own back once it no longer stands behind them. */
async function dismissStale(github: AutoMergeClient, { headRefOid: head }: PullNode, approvals: Approval[], { action }: BotDecision) {
  for (const { id, commit } of approvals) {
    if (commit?.oid === head && action !== "hold") continue;
    await github.graphql(DISMISS, { review: id, message: DISMISS_MESSAGE });
  }
}

interface Result {
  node: PullNode;
  decision: BotDecision;
  note: string;
}

const cell = (text: string) => text.replace(/[&<>]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[char]!);

async function writeSummary(core: Core, results: Result[], live: boolean) {
  core.summary.addHeading(live ? "Auto-merge" : "Auto-merge (dry run, nothing changed)");
  core.summary.addTable([
    ["PR", "Title", "Action", "Why"].map((data) => ({ data, header: true })),
    ...results.map(({ node, decision, note }) => [
      `<a href="${node.url}">#${node.number}</a>`,
      cell(node.title),
      decision.action + note,
      cell(decision.reason),
    ]),
  ]);
  await core.summary.write();
}

export interface AutoMergeInputs {
  github: AutoMergeClient;
  context: { repo: Repo };
  core: Core;
  live: boolean;
  /** Folder holding a checkout of main's `.github`. */
  root: string;
}

export default async function autoMerge({ github, context, core, live, root }: AutoMergeInputs) {
  const { repo } = context;
  const main: Omit<MainBranch, "files"> = { safeActions: safeActions(readGitHubFolder(root)) };
  const used: Partial<Record<BotAction, number>> = {};
  const results: Result[] = [];
  let failures = 0;

  // Newest first, so an older PR for the same dependency is closed instead of merged and replaced.
  for (const { number, automated } of await openPulls(github, repo)) {
    try {
      const { node, me, approvals } = await fetchPull(github, repo, number);
      if (node.state !== "OPEN") continue;
      const decision: BotDecision = automated
        ? await decideAutomated(github, repo, node, me, main)
        : await decidePeoples(github, repo, node);
      const result: Result = { node, decision, note: "" };
      results.push(result);
      core.info(`#${number}: ${decision.action} (${decision.reason})`);

      const count = (used[decision.action] ?? 0) + 1;
      if (count > (MAX_PER_RUN[decision.action] ?? Infinity)) {
        result.note = " (next run)";
        continue;
      }
      used[decision.action] = count;
      if (!live) continue;
      result.note = " (failed)";
      await dismissStale(github, node, approvals, decision);
      await apply(github, node, approvals, decision);
      result.note = "";
    } catch (error) {
      failures += 1;
      core.error(`#${number}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  await writeSummary(core, results, live);
  if (failures > 0) core.setFailed(`${failures} PR(s) could not be handled.`);
}
