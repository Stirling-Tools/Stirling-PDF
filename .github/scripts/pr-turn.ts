// Keeps waiting-on-author current. The daily triage adds and removes it from each ready
// PR's history, because no event a review raises can label a fork's PR: GitHub runs it
// from the fork, so it waits for a maintainer to approve the run, and fails outright
// once the PR conflicts. pr-turn-labels.yml removes it as soon as the author responds:
// at once for a comment, and for a push, re-request or ready once the PR's own run
// completes, which has the same limits. This file owns waiting-on-author and no other
// label.
//
// The author's turn starts with a changes-requested review from someone who can push, or
// the label added by hand. It ends when the author pushes, comments, replies to a review,
// re-requests review or marks the PR ready, when someone who can push approves, when a
// changes-requested review is dismissed, or when the label is removed.

import {
  type Core,
  type GitHubClient,
  type IssueRef,
  LABELS,
  pullRequestsAtHead,
  type Repo,
  removeLabel,
  type TriggeringRun,
} from "./github.ts";

/** The parts of a github-script `context.payload` the author's responses carry. */
export interface TurnPayload {
  issue?: { number: number; user: { login: string }; pull_request?: unknown };
  comment?: { user: { login: string } };
  workflow_run?: ResponseRun;
}

/** The parts of a github-script `context.payload.workflow_run` an author's response reads. */
export type ResponseRun = TriggeringRun & { actor: { login: string }; created_at: string };

// Reviews come from `reviews`, not the timeline: a reply to a review thread is a review
// of its own, and the timeline leaves those out.
const REVIEWS_QUERY = `
  query($owner: String!, $repo: String!, $number: Int!) {
    repository(owner: $owner, name: $repo) {
      pullRequest(number: $number) {
        author { login }
        headRefOid
        reviews(last: 100) {
          nodes { __typename submittedAt state authorCanPushToRepository author { login __typename } commit { oid } }
        }
      }
    }
  }
`;

const TIMELINE_QUERY = `
  query($owner: String!, $repo: String!, $number: Int!, $before: String) {
    repository(owner: $owner, name: $repo) {
      pullRequest(number: $number) {
        timelineItems(
          last: 100
          before: $before
          itemTypes: [ISSUE_COMMENT, REVIEW_REQUESTED_EVENT, READY_FOR_REVIEW_EVENT, REVIEW_DISMISSED_EVENT, LABELED_EVENT, UNLABELED_EVENT]
        ) {
          pageInfo { hasPreviousPage startCursor }
          nodes {
            __typename
            ... on IssueComment { createdAt author { login } }
            ... on ReviewRequestedEvent { createdAt actor { login } }
            ... on ReadyForReviewEvent { createdAt actor { login } }
            ... on ReviewDismissedEvent { createdAt previousReviewState }
            ... on LabeledEvent { createdAt label { name } }
            ... on UnlabeledEvent { createdAt label { name } }
          }
        }
      }
    }
  }
`;

type Login = { login: string } | null;

/** One review as REVIEWS_QUERY returns it: must stay in sync with the query. */
export interface ReviewNode {
  __typename: "PullRequestReview";
  submittedAt: string | null;
  state: string;
  authorCanPushToRepository: boolean;
  author: { login: string; __typename: string } | null;
  commit: { oid: string } | null;
}

/** One timeline item as TIMELINE_QUERY returns it: must stay in sync with the query. */
export type TimelineItem =
  | { __typename: "IssueComment"; createdAt: string; author: Login }
  | { __typename: "ReviewRequestedEvent" | "ReadyForReviewEvent"; createdAt: string; actor: Login }
  | { __typename: "ReviewDismissedEvent"; createdAt: string; previousReviewState: string }
  | { __typename: "LabeledEvent" | "UnlabeledEvent"; createdAt: string; label: { name: string } };

export interface ReviewsPage {
  repository: {
    pullRequest: { author: Login; headRefOid: string; reviews: { nodes: ReviewNode[] } } | null;
  };
}

export interface TimelinePage {
  repository: {
    pullRequest: {
      timelineItems: {
        pageInfo: { hasPreviousPage: boolean; startCursor: string | null };
        nodes: TimelineItem[];
      };
    } | null;
  };
}

type Turn = "author" | "maintainers";

interface TurnMove {
  at: number;
  turn: Turn;
}

const isBy = (actor: Login, author: string | undefined) => actor !== null && actor.login === author;

function reviewTurn(review: ReviewNode, author: string | undefined, headOid: string): Turn | null {
  if (isBy(review.author, author)) return "maintainers";
  // Review bots can have push access, but only a person's verdict moves the turn.
  if (review.author?.__typename === "Bot" || !review.authorCanPushToRepository) return null;
  if (review.state === "APPROVED") return "maintainers";
  // A push has no time to compare against, so one since the review shows as the review
  // being of an older commit.
  return review.state === "CHANGES_REQUESTED" && review.commit?.oid === headOid ? "author" : null;
}

function timelineTurn(item: TimelineItem, author: string | undefined): Turn | null {
  const isAuthor = (actor: Login) => isBy(actor, author);
  switch (item.__typename) {
    case "IssueComment":
      return isAuthor(item.author) ? "maintainers" : null;
    case "ReviewRequestedEvent":
    case "ReadyForReviewEvent":
      return isAuthor(item.actor) ? "maintainers" : null;
    case "ReviewDismissedEvent":
      return item.previousReviewState === "CHANGES_REQUESTED" ? "maintainers" : null;
    case "LabeledEvent":
    case "UnlabeledEvent":
      if (item.label.name !== LABELS.waitingOnAuthor) return null;
      return item.__typename === "LabeledEvent" ? "author" : "maintainers";
  }
}

const move = (at: string | null, turn: Turn | null): TurnMove[] => (at === null || turn === null ? [] : [{ at: Date.parse(at), turn }]);

const latestMove = (moves: TurnMove[]) =>
  moves.reduce<TurnMove | null>((latest, candidate) => (latest === null || candidate.at >= latest.at ? candidate : latest), null);

// Pages run newest first, so the first page with a move holds the latest one.
async function latestTimelineMove(github: GitHubClient, repo: Repo, number: number, author: string | undefined) {
  let before: string | null = null;
  do {
    const page: TimelinePage = await github.graphql(TIMELINE_QUERY, { ...repo, number, before });
    const items = page.repository.pullRequest?.timelineItems;
    if (!items) return null;
    const latest = latestMove(items.nodes.flatMap((item) => move(item.createdAt, timelineTurn(item, author))));
    if (latest !== null) return latest;
    before = items.pageInfo.hasPreviousPage ? items.pageInfo.startCursor : null;
  } while (before !== null);
  return null;
}

/**
 * Whether the PR is waiting on its author. Read from the PR's history rather than the
 * event at hand, so runs that overlap, arrive late or are re-run all agree.
 */
async function authorHasTurn(github: GitHubClient, { owner, repo }: Repo, number: number, labelled: boolean): Promise<boolean> {
  const page = await github.graphql<ReviewsPage>(REVIEWS_QUERY, { owner, repo, number });
  const pr = page.repository.pullRequest;
  if (pr === null) return false;
  const author = pr.author?.login;
  const fromReviews = latestMove(pr.reviews.nodes.flatMap((review) => move(review.submittedAt, reviewTurn(review, author, pr.headRefOid))));
  // Without the label, each time it went on it came off again later, so only a review
  // can have given the author the turn.
  if (!labelled && fromReviews?.turn !== "author") return false;
  const fromTimeline = await latestTimelineMove(github, { owner, repo }, number, author);
  return latestMove([fromReviews, fromTimeline].filter((latest) => latest !== null))?.turn === "author";
}

/** The PR whose author the comment shows responding, or null. */
export function answeredPull(payload: TurnPayload): number | null {
  const { issue, comment } = payload;
  return issue?.pull_request && comment?.user.login === issue.user.login ? issue.number : null;
}

const RESPONSE_QUERY = `
  query($owner: String!, $repo: String!, $number: Int!) {
    repository(owner: $owner, name: $repo) {
      pullRequest(number: $number) {
        author { login }
        timelineItems(last: 100, itemTypes: [LABELED_EVENT]) { nodes { ... on LabeledEvent { createdAt label { name } } } }
      }
    }
  }
`;

interface ResponsePage {
  repository: {
    pullRequest: { author: Login; timelineItems: { nodes: { createdAt: string; label: { name: string } }[] } } | null;
  };
}

// The run's actor raised the pull_request event, and is the one thing about the run a
// fork cannot set. A run can wait hours for approval, so a label added since it was
// created asks for more than this response gave.
async function answeredByRun(github: GitHubClient, repo: Repo, run: ResponseRun) {
  const answered: number[] = [];
  for (const number of await pullRequestsAtHead(github, repo, run, ["OPEN"])) {
    const pr = (await github.graphql<ResponsePage>(RESPONSE_QUERY, { ...repo, number })).repository.pullRequest;
    if (pr === null || !isBy(pr.author, run.actor.login)) continue;
    const relabelled = pr.timelineItems.nodes.some(
      (event) => event.label.name === LABELS.waitingOnAuthor && Date.parse(event.createdAt) > Date.parse(run.created_at),
    );
    if (!relabelled) answered.push(number);
  }
  return answered;
}

async function answeredPulls(github: GitHubClient, repo: Repo, payload: TurnPayload) {
  if (payload.workflow_run) return answeredByRun(github, repo, payload.workflow_run);
  const number = answeredPull(payload);
  return number === null ? [] : [number];
}

/** pr-turn-labels.yml's entry point: hands the turn back as soon as the author responds. */
export async function updateTurnLabel({
  github,
  context,
  core,
}: {
  github: GitHubClient;
  context: { repo: Repo; payload: TurnPayload };
  core: Pick<Core, "info">;
}) {
  for (const number of await answeredPulls(github, context.repo, context.payload)) {
    await removeLabel(github, { ...context.repo, issue_number: number }, LABELS.waitingOnAuthor);
    core.info(`#${number}: -${LABELS.waitingOnAuthor}`);
  }
}

/**
 * Adds or removes waiting-on-author to match the PR's history, given whether it carries
 * the label now. Returns whether the PR is waiting on its author; changes nothing unless
 * `live`.
 */
export async function syncTurnLabel(github: GitHubClient, issue: IssueRef, labelled: boolean, live: boolean) {
  const waiting = await authorHasTurn(github, issue, issue.issue_number, labelled);
  if (live && waiting && !labelled) await github.rest.issues.addLabels({ ...issue, labels: [LABELS.waitingOnAuthor] });
  if (live && !waiting && labelled) await removeLabel(github, issue, LABELS.waitingOnAuthor);
  return waiting;
}
