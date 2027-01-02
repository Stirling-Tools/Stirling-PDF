# AI QA

Give it a branch and what the branch should do. AI testers use the app in real browsers, and you get one report.

## Use it

Actions > **AI QA** > **Run workflow**, or:

```
gh workflow run ai-qa.yml -f branch=my-feature -f requirements="Team leaders can rename their team. Members cannot."
```

Pick a size with `-f size=...`, and add `-f fix=true` to have fixes written too:

| Size | Testers | Expected AI cost | For |
|---|---|---|---|
| `quick` (default) | Beginner, phone user, and regular user after an update | about $3 | An ordinary PR |
| `full` | All five ready-made users and 3 missions written for the change | about $10 with fixes | A big feature |
| `thorough` | The same with 6 missions | about $16 with fixes | A release or a risky change |

Small fixes rarely need it. In Claude Code, `/ai-qa-remote` starts a run here, or reads a finished one and lists what is not fixed. `/ai-qa-local` does the same work on your own computer.

The run page shows the summary. The `ai-qa-report` download has screenshots, steps and everything that was checked. Each `ai-qa-test-*` download has that tester's video.

## What happens

1. **Build** the branch's image, or reuse its PR preview image.
2. **Plan**, for `full` and `thorough` only: missions written from the requirements and the diff.
3. **Test** in parallel. The ready-made users in `profiles.json` are a beginner, an expert in a hurry, someone on a phone, someone using only the keyboard, and a regular user after an update. Each tester gets their own machine with the new build and the last release, one role, and a desktop or phone screen. They move, hover, drag and tap like a person, and every session is recorded as a video.
4. **Measure**, with scripts and no AI:
   - **Upgrade**: accounts, teams and settings survive the move from the last release, and going back still works.
   - **Speed**: page load, tools, 20 jobs at once, memory, start-up and image size against the last release.
   - **Screens**: about 50 pages in light, dark and phone views, checked for contrast, accessibility rules, cut-off or covered controls, overflow, keyboard focus and script errors. Only what the last release does not have counts as new.
5. **Confirm.** Another agent must reproduce each finding before it counts.
6. **Fix**, if asked: new problems are fixed on a separate `ai-fix/...` branch. Your branch is never touched and no PR is opened.
7. **Retest** the fixes on a fresh build, with before and after screenshots.
8. **Report**, including anything that was not finished.

Roles: admin, member, team leader, web-only, rate-limited, signed out.

Planning uses Opus. Testing, confirming, fixing and retesting use Sonnet.

## Limits

- Runs, reports and screenshots are public, like everything in this repo's Actions. Do not put secrets or unannounced security problems in the requirements.
- Only branches in this repo, never forks.
- **Most it may spend** is split between the agents, so a run can pass it only by the last reply of each. The report shows the real cost.
- A scripted scan cannot judge whether something makes sense, and it does not replace testing with a screen reader or a real phone.
- Fixes get one attempt. What is left is listed as open.
- It does not replace the normal PR checks, which still run the scripted tests.

## Run it locally

`/ai-qa-local` in Claude Code builds your working copy, runs everything and offers to fix what it finds. By hand, with Docker and a signed-in `claude` or `ANTHROPIC_API_KEY`:

```
cd testing/ai-qa && npm ci && npx playwright install chromium
export NEW_IMAGE=stirling-pdf:mine REQUIREMENTS="..." SIZE=quick
node run.mts local ../.. out      # everything except speed
node run.mts test out/plan.json 0 out      # or one stage: test, upgrade, speed, screens
```

`local` picks free ports, and runs two testers at once if Docker has 20 GB of memory. For a single stage, `NEW_PORT` and `OLD_PORT` move the apps off 8080 and 8081. `PREMIUM_KEY` turns on teams and the leader role. `CLAUDE_BIN` picks the `claude` program if npm did not install one.
