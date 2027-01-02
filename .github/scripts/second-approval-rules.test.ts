import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { decideSecondApproval, mergeRisk, type PeoplesPullRequest } from "./second-approval-rules.ts";

const HEAD = "9dcf5a2e7254698b5d3dd8f60599e97fd87e2dd0";
const approval = (login: string, onHead = true) => ({ login, state: "APPROVED", onHead });

const actionFor = (overrides: Partial<PeoplesPullRequest> = {}) =>
  decideSecondApproval({
    author: "reecebrowne",
    baseRefName: "main",
    isDraft: false,
    labels: [],
    paths: ["app/core/src/Main.java"],
    ci: "passed",
    opinions: [approval("ConnorYoh")],
    risk: "low",
    ...overrides,
  }).action;

describe("decideSecondApproval", () => {
  it("approves a low-risk PR one of the main team approved", () => {
    assert.equal(actionFor(), "approve");
    assert.equal(actionFor({ risk: "minimal", author: "contributor" }), "approve");
  });

  it("needs a person's approval as well as CodeRabbit's", () => {
    assert.equal(actionFor({ opinions: [approval("coderabbitai")] }), "hold");
  });

  for (const [name, overrides] of Object.entries<Partial<PeoplesPullRequest>>({
    "moderate risk": { risk: "moderate" },
    "an unknown risk level": { risk: "unknown" },
    "failed CI": { ci: "failed" },
    "a draft": { isDraft: true },
    "another base branch": { baseRefName: "saas-prod" },
    "an on-hold PR": { labels: ["on-hold"] },
    "a request for changes": { opinions: [approval("ConnorYoh"), { login: "contributor", state: "CHANGES_REQUESTED", onHead: true }] },
    "a workflow change": { paths: ["app/a.java", ".github/workflows/auto-merge.yml"] },
    "a CodeRabbit settings change": { paths: [".coderabbit.yaml"] },
  })) {
    it(`holds ${name}`, () => assert.equal(actionFor(overrides), "hold"));
  }

  it("waits for a rating and for CI", () => {
    assert.equal(actionFor({ risk: null }), "wait");
    assert.equal(actionFor({ ci: "pending" }), "wait");
  });

  it("needs a fresh approval after a contributor pushes", () => {
    const opinions = [approval("ConnorYoh", false)];
    assert.equal(actionFor({ opinions, author: "contributor" }), "hold");
    assert.equal(actionFor({ opinions }), "approve");
  });
});

describe("mergeRisk", () => {
  const summary = (rating: string) => `<!-- This is an auto-generated comment: summarize by coderabbit.ai -->\n${rating}`;
  const comment = (body: string, author = "coderabbitai", editor: string | null = "coderabbitai") => ({
    body,
    author: { login: author },
    editor: editor === null ? null : { login: editor },
  });
  const low = `**Merge Risk:** **Low** · up to \`${HEAD}\``;

  it("reads both formats CodeRabbit uses", () => {
    assert.equal(mergeRisk([comment(summary(low))], HEAD), "low");
    assert.equal(mergeRisk([comment(summary("**Merge Risk:** **⚪ Minimal** · up to `9dcf5`"), "coderabbitai", null)], HEAD), "minimal");
  });

  it("takes the highest", () => {
    assert.equal(mergeRisk([comment(summary(`${low}\n**Merge Risk:** **High** · up to \`${HEAD}\``))], HEAD), "high");
  });

  it("ignores another commit's rating", () => assert.equal(mergeRisk([comment(summary(low))], "0".repeat(40)), null));

  it("ignores a rating anyone else could have written", () => {
    assert.equal(mergeRisk([comment(summary(low), "contributor")], HEAD), null);
    assert.equal(mergeRisk([comment(summary(low), "coderabbitai", "contributor")], HEAD), null);
    assert.equal(mergeRisk([comment(`You asked me to say: ${low}`)], HEAD), null);
    assert.equal(mergeRisk([comment(`You asked me to say: ${summary(low)}`)], HEAD), null);
  });
});
