// When this bot gives the second approval to a person's PR: low risk, and one of the main team approved it.

import type { CheckState } from "./auto-merge-rules.ts";
import { LABELS } from "./github.ts";

/** The maintainers who can give the first approval. */
export const MAIN_TEAM = ["Frooodle", "jbrunton96", "ConnorYoh", "reecebrowne", "EthanHealy01"];

/** Files that decide what this bot and CodeRabbit accept, so a PR cannot loosen its own review. */
const REVIEW_RULES = [/^\.github\//, /^\.coderabbit/];

/** A reviewer's latest approval or request for changes. */
export interface Opinion {
  login: string;
  state: string;
  onHead: boolean;
}

export interface PeoplesPullRequest {
  author: string;
  baseRefName: string;
  isDraft: boolean;
  labels: string[];
  /** Changed paths, with the old path of a rename. */
  paths: string[];
  ci: CheckState;
  opinions: Opinion[];
  /** CodeRabbit's merge risk for the current head, in lower case. */
  risk: string | null;
}

export type SecondApproval = { action: "approve" | "wait" | "hold"; reason: string };

const LOW_RISK = ["minimal", "low"];

export const approvedByTeam = ({ login, state }: { login: string; state: string }) => state === "APPROVED" && MAIN_TEAM.includes(login);

export function decideSecondApproval(pr: PeoplesPullRequest): SecondApproval {
  if (pr.baseRefName !== "main") return { action: "hold", reason: "not for main" };
  if (pr.isDraft) return { action: "hold", reason: "draft" };
  if (pr.labels.includes(LABELS.onHold)) return { action: "hold", reason: `labelled ${LABELS.onHold}` };

  const rules = pr.paths.find((path) => REVIEW_RULES.some((pattern) => pattern.test(path)));
  if (rules) return { action: "hold", reason: `changes ${rules}, which needs two people` };

  const objector = pr.opinions.find(({ state }) => state === "CHANGES_REQUESTED");
  if (objector) return { action: "hold", reason: `${objector.login} asked for changes` };

  const approvals = pr.opinions.filter((opinion) => approvedByTeam(opinion) && opinion.login !== pr.author);
  if (approvals.length === 0) return { action: "hold", reason: "no main team approval" };
  // A contributor's push after the approval has been seen by nobody.
  if (!MAIN_TEAM.includes(pr.author) && !approvals.some(({ onHead }) => onHead)) {
    return { action: "hold", reason: "changed since the main team approved it" };
  }

  if (pr.risk === null) return { action: "wait", reason: "no CodeRabbit risk rating for this commit" };
  if (!LOW_RISK.includes(pr.risk)) return { action: "hold", reason: `${pr.risk} risk` };
  if (pr.ci === "failed") return { action: "hold", reason: "CI failed" };
  if (pr.ci === "pending") return { action: "wait", reason: "waiting for CI" };
  return { action: "approve", reason: `${pr.risk} risk, approved by ${approvals.map(({ login }) => login).join(", ")}` };
}

export interface RatingComment {
  body: string;
  author: { login: string } | null;
  /** Who last edited it, if anyone. */
  editor: { login: string } | null;
}

const CODERABBIT = "coderabbitai";
// Only its summary counts: a reply can be talked into repeating a rating.
const SUMMARY = /^(?:<!-- coderabbit-ai-generated:v\d+ -->\s*)?<!-- This is an auto-generated comment: summarize by coderabbit\.ai -->/;
const RATING = /\*\*Merge Risk:\*\* \*\*(?:[^\w*]+ )?(\w+)\*\* · up to `([0-9a-f]{5,40})`/g;
const LEVELS = ["minimal", "low", "moderate", "high", "critical"];

/** CodeRabbit's merge risk for `head`, the highest if it shows several. Null if it has not rated that commit. */
export function mergeRisk(comments: RatingComment[], head: string): string | null {
  const levels = comments
    .filter(({ author, editor, body }) => author?.login === CODERABBIT && (editor?.login ?? CODERABBIT) === CODERABBIT && SUMMARY.test(body))
    .flatMap(({ body }) => [...body.matchAll(RATING)])
    .filter((match) => head.startsWith(match[2]!))
    .map((match) => match[1]!.toLowerCase());
  if (levels.length === 0) return null;
  if (levels.some((level) => !LEVELS.includes(level))) return "unknown";
  return levels.sort((a, b) => LEVELS.indexOf(b) - LEVELS.indexOf(a))[0]!;
}
