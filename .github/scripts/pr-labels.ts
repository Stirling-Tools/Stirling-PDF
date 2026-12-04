// Labels a PR by its title, changed files and base branch, which is how the generated
// release notes (.github/release.yml) sort it. auto-labelerV2.yml runs it as the PR
// changes. This file owns every label RULES names, and no other: each is on a PR exactly
// while one of its rules matches, so a hand-added one comes off on the next push.

import {
  allPages,
  type Core,
  type GitHubClient,
  PER_PAGE,
  pullRequestsAtHead,
  type Repo,
  removeLabel,
  type TriggeringRun,
} from "./github.ts";

/** A rule matches on any regex search hit; a file rule on any changed file, old name or new. */
export type LabelRule = { label: string } & ({ title: RegExp } | { baseBranch: RegExp } | { files: RegExp[] });

export const RULES: LabelRule[] = [
  { label: "Bugfix", title: /^fix(\([^)]*\))?:|^fix:.*/ },
  { label: "enhancement", title: /^feat(\([^)]*\))?:|^feat:.*/ },
  { label: "build", title: /^build(\([^)]*\))?:|^build:.*/ },
  { label: "chore", title: /^chore(\([^)]*\))?:|^chore:.*/ },
  { label: "ci", title: /^ci(\([^)]*\))?:|^ci:.*/ },
  { label: "ci", title: /^.*\(ci\):.*/ },
  { label: "perf", title: /^perf(\([^)]*\))?:|^perf:.*/ },
  { label: "refactor", title: /^refactor(\([^)]*\))?:|^refactor:.*/ },
  { label: "revert", title: /^revert(\([^)]*\))?:|^revert:.*/ },
  { label: "style", title: /^style(\([^)]*\))?:|^style:.*/ },
  { label: "Documentation", title: /^docs(\([^)]*\))?:|^docs:.*/ },
  { label: "Documentation", title: /^.*\(docs\):.*/ },
  { label: "dependencies", title: /^deps(\([^)]*\))?:|^deps:.*/ },
  { label: "dependencies", title: /^.*\(deps\):.*/ },
  { label: "API", title: /.*openapi.*|.*swagger.*|.*api.*/ },
  { label: "v3", baseBranch: /V3/ },
  {
    label: "Translation",
    files: [
      /frontend\/public\/locales\/[a-zA-Z]{2}-[a-zA-Z\-]{2,7}\/translation.toml/,
      /scripts\/ignore_translation.toml/,
      /scripts\/remove_translation_keys.sh/,
      /scripts\/replace_translation_line.sh/,
      /scripts\/translations\/.*/,
      /.github\/scripts\/check_language_toml.py/,
      /scripts\/counter_translation_v3.py/,
    ],
  },
  {
    label: "Front End",
    files: [
      /app\/core\/src\/main\/resources\/static\/.*/,
      /app\/proprietary\/src\/main\/resources\/static\/.*/,
      /app\/saas\/src\/main\/resources\/static\/.*/,
      /frontend\/.*/,
      /.taskfiles\/frontend.yml/,
    ],
  },
  {
    label: "Tauri",
    files: [
      /frontend\/src-tauri\/.*/,
    ],
  },
  {
    label: "engine",
    files: [
      /engine\/.*/,
    ],
  },
  {
    label: "Java",
    files: [
      /app\/common\/src\/main\/java\/.*.java/,
      /app\/proprietary\/src\/main\/java\/.*.java/,
      /app\/core\/src\/main\/java\/.*.java/,
      /app\/saas\/src\/main\/java\/.*.java/,
    ],
  },
  {
    label: "Back End",
    files: [
      /app\/core\/src\/main\/java\/stirling\/software\/SPDF\/config\/.*/,
      /app\/core\/src\/main\/java\/stirling\/software\/SPDF\/controller\/.*/,
      /app\/core\/src\/main\/resources\/settings.yml.template/,
      /app\/core\/src\/main\/resources\/application.properties/,
      /app\/proprietary\/src\/main\/resources\/application-proprietary.properties/,
      /app\/saas\/src\/main\/resources\/application-dev.properties/,
      /app\/saas\/src\/main\/resources\/application-saas.properties/,
      /app\/core\/src\/main\/resources\/banner.txt/,
      /app\/core\/src\/main\/resources\/static\/python\/png_to_webp.py/,
      /application.properties/,
    ],
  },
  {
    label: "Security",
    files: [
      /app\/proprietary\/src\/main\/java\/stirling\/software\/proprietary\/security\/.*/,
      /scripts\/download-security-jar.sh/,
      /.github\/workflows\/dependency-review.yml/,
      /.github\/workflows\/scorecards.yml/,
    ],
  },
  {
    label: "API",
    files: [
      /app\/core\/src\/main\/java\/stirling\/software\/SPDF\/config\/OpenApiConfig.java/,
      /app\/core\/src\/main\/java\/stirling\/software\/SPDF\/controller\/web\/MetricsController.java/,
      /app\/core\/src\/main\/java\/stirling\/software\/SPDF\/controller\/api\/.*/,
      /app\/core\/src\/main\/java\/stirling\/software\/SPDF\/model\/api\/.*/,
      /app\/core\/src\/main\/java\/stirling\/software\/SPDF\/service\/ApiDocService.java/,
      /app\/proprietary\/src\/main\/java\/stirling\/software\/proprietary\/security\/controller\/api\/.*/,
      /app\/core\/src\/main\/resources\/static\/python\/png_to_webp.py/,
      /.github\/workflows\/swagger.yml/,
    ],
  },
  {
    label: "Documentation",
    files: [
      /.*.md/,
      /scripts\/counter_translation.py/,
      /scripts\/ignore_translation.toml/,
    ],
  },
  {
    label: "Docker",
    files: [
      /.github\/workflows\/build.yml/,
      /.github\/workflows\/push-docker.yml/,
      /Dockerfile/,
      /Dockerfile.fat/,
      /Dockerfile.ultra-lite/,
      /exampleYmlFiles\/.*.yml/,
      /scripts\/download-security-jar.sh/,
      /scripts\/init.sh/,
      /scripts\/init-without-ocr.sh/,
      /scripts\/installFonts.sh/,
      /test.sh/,
      /test2.sh/,
      /^docker\//,
    ],
  },
  {
    label: "Devtools",
    files: [
      /.devcontainer\/.*/,
      /Dockerfile.dev/,
      /.vscode\/.*/,
      /.editorconfig/,
      /.pre-commit-config/,
      /.github\/workflows\/pre_commit.yml/,
      /devGuide\/.*/,
      /devTools\/.*/,
    ],
  },
  {
    label: "Test",
    files: [
      /app\/common\/src\/test\/.*/,
      /app\/proprietary\/src\/test\/.*/,
      /app\/core\/src\/test\/.*/,
      /app\/saas\/src\/test\/.*/,
      /testing\/.*/,
      /.github\/workflows\/scorecards.yml/,
      /exampleYmlFiles\/test_cicd.yml/,
    ],
  },
  {
    label: "GitHub",
    files: [
      /.github\/.*/,
    ],
  },
  {
    label: "Gradle",
    files: [
      /gradle\/.*/,
      /gradlew/,
      /gradlew.bat/,
      /settings.gradle/,
      /build.gradle/,
      /app\/common\/build.gradle/,
      /app\/proprietary\/build.gradle/,
      /app\/core\/build.gradle/,
      /app\/saas\/build.gradle/,
    ],
  },
];

/** The parts of a PR the rules read. */
export interface LabelTarget {
  title: string;
  baseRef: string;
  files: string[];
  labels: string[];
}

function matches(rule: LabelRule, pr: LabelTarget) {
  if ("title" in rule) return rule.title.test(pr.title);
  if ("baseBranch" in rule) return rule.baseBranch.test(pr.baseRef);
  return rule.files.some((pattern) => pr.files.some((file) => pattern.test(file)));
}

/** The RULES labels to add to and remove from the PR. */
export function labelChanges(pr: LabelTarget) {
  const wanted = new Map<string, boolean>();
  for (const rule of RULES) wanted.set(rule.label, (wanted.get(rule.label) ?? false) || matches(rule, pr));
  const labels = [...wanted];
  return {
    add: labels.filter(([label, want]) => want && !pr.labels.includes(label)).map(([label]) => label),
    remove: labels.filter(([label, want]) => !want && pr.labels.includes(label)).map(([label]) => label),
  };
}

const PULL_REQUEST_QUERY = `
  query($owner: String!, $repo: String!, $number: Int!) {
    repository(owner: $owner, name: $repo) {
      pullRequest(number: $number) { title baseRefName labels(first: 100) { nodes { name } } }
    }
  }`;

interface PullRequestNode {
  title: string;
  baseRefName: string;
  labels: { nodes: { name: string }[] };
}

async function fetchLabelTarget(github: GitHubClient, repo: Repo, number: number): Promise<LabelTarget> {
  const { repository } = await github.graphql<{ repository: { pullRequest: PullRequestNode } }>(PULL_REQUEST_QUERY, { ...repo, number });
  const changed = await allPages((page) => github.rest.pulls.listFiles({ ...repo, pull_number: number, per_page: PER_PAGE, page }));
  const { title, baseRefName, labels } = repository.pullRequest;
  return {
    title,
    baseRef: baseRefName,
    files: changed.flatMap((file) => (file.previous_filename === undefined ? [file.filename] : [file.filename, file.previous_filename])),
    labels: labels.nodes.map((label) => label.name),
  };
}

/** auto-labelerV2.yml's entry point: relabels each open PR at the triggering run's commit. */
export async function labelPullRequestsAtHead({
  github,
  context,
  core,
}: {
  github: GitHubClient;
  context: { repo: Repo; payload: { workflow_run: TriggeringRun } };
  core: Pick<Core, "info">;
}) {
  for (const number of await pullRequestsAtHead(github, context.repo, context.payload.workflow_run, ["OPEN"])) {
    const { add, remove } = labelChanges(await fetchLabelTarget(github, context.repo, number));
    const issue = { ...context.repo, issue_number: number };
    if (add.length > 0) await github.rest.issues.addLabels({ ...issue, labels: add });
    for (const label of remove) await removeLabel(github, issue, label);
    const changes = [...add.map((label) => `+${label}`), ...remove.map((label) => `-${label}`)];
    core.info(`#${number}: ${changes.length > 0 ? changes.join(" ") : "no change"}`);
  }
}
