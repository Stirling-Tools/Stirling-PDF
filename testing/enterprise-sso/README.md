# Enterprise SaaS SAML lab

This lab runs Keycloak as a real SAML identity provider and drives the SaaS application's company-login page through Supabase. It uses the backend from this PR and the companion Supabase migration from SaaS PR #351. It does not use the self-hosted Java SAML integration, fake JWTs, mocked browser requests or an authentication bypass.

The local container is only the identity provider. The application runs locally against a **disposable hosted Supabase test project or PR preview**. This preserves the application's HTTPS and JWT validation requirements and exercises the deployed Supabase Auth behavior. The script does not create a hosted project, apply database migrations, change billing or deploy edge functions.

## Start the identity provider

Requirements: Node 22.18+, Docker with Compose v2, the repository frontend dependencies, and Playwright Chromium. From the repository root:

```sh
task e2e:company-sso:up
task e2e:install -- chromium
```

`up` initializes `.test-state/enterprise-sso/` once and starts Keycloak on <http://localhost:18080>. It creates `owner` and `employee` users with generated passwords. Open `config.json` in that ignored directory for the user password and `lab-admin` password. The owner uses `owner@enterprise-sso.example.com`; the employee uses `employee@enterprise-sso.example.com`. These do not send email. Keycloak data and signing keys persist across `down`/`up`.

To initialize the files without starting Docker:

```sh
node testing/enterprise-sso/lab.mts init
```

## Prepare the test SaaS project

1. Use an isolated Supabase project or the companion PR's preview. Apply the complete SaaS migration history, including `20261217000000_company_sso.sql`, before starting the backend. Deploy the companion functions according to [the deployment notes](../../docs/developer/ENTERPRISE_SSO.md). Do not use the minimal SQL unit-test fixture as an application database.
2. Enable SAML in Supabase Authentication providers. Set the disposable project's Site URL to the running web app root so failed SAML responses return to the correct port. Allow `http://localhost:5173/company-sso**` as a redirect URL for this local test; use the actual app origin/base path if different. Keep email/password sign-in available for original-account proof. Use an ES256 or RS256 project signing key published in its JWKS, with the matching issuer/audience in Java and MCP. Legacy HS256 tokens are not accepted by these verifiers.
3. Prepare the preview with the companion repository's `dev:prepare` command below, or fill `app/.env.saas.local` with this project's `SAAS_DEV_PROJECT_REF`, `SAAS_DEV_PUBLISHABLE_KEY`, `SAAS_DEV_DB_PASSWORD` and any required DB URL/username. Add `APP_COMPANYSSO_ENABLED=true` and `APP_COMPANYSSO_SERVICEROLEKEY=<test project's service-role key>` there (Spring removes hyphens when mapping these property names to environment variables). The secret belongs only in the backend environment, never in a Vite variable or the browser test configuration.
4. Start `task dev:saas`. It may choose free ports: copy the actual app and backend URLs into the lab configuration. Create an ordinary password account, create a disposable company team, and activate its Enterprise trial through the normal UI. Record its numeric team ID. The account must be a team leader. An account email different from the Keycloak owner's email exercises explicit conversion without email matching.
5. Edit `.test-state/enterprise-sso/config.json`: set `disposable` to `true`, `projectRef`, `supabaseUrl`, `publishableKey`, `appUrl`, `apiUrl`, `expectedTeamId`, and the ordinary leader's `email`/`password`. Keep `idp` as `keycloak`. No service-role key is needed by the harness.

The configuration is intentionally incomplete after initialization: no default points at the shared staging or production project. It and all generated credentials, metadata, checkpoints and results are gitignored. Do not commit or upload that directory.

From the companion SaaS checkout, with Supabase CLI login or `SUPABASE_ACCESS_TOKEN` configured:

```powershell
npm.cmd run dev:prepare -- --parent-ref "<parent-project-ref>" --branch codex/enterprise-sso-data-boundary --app-dir "<absolute-Stirling-PDF-checkout>"
```

Use `npm.cmd` in Windows PowerShell; use `npm` elsewhere. Preparation selects the exact disposable preview, checks its migration history, prepares the Stripe schema and writes ignored local connection settings. It does not enable SAML, supply the SSO service-role setting or configure redirect URLs. If `task dev:saas` selects another frontend port, update the Site URL, Supabase callback allowlist and lab `appUrl` before testing.

## Configure and run

```sh
task e2e:company-sso:configure
task e2e:company-sso:doctor
task e2e:company-sso:test -- --headed
```

`configure` fetches the real Supabase SP metadata, configures a Keycloak SAML client with its exact Entity ID, ACS and signing certificate, and saves `idp.xml`. The IdP signs its responses/assertions and verifies signed requests. Metadata XML is uploaded directly, so the hosted Supabase service does not need to fetch a localhost URL; the browser follows the local IdP redirect. Run the browser on the same machine as the IdP.

`doctor` checks live metadata against the settings returned by Stirling, authenticates the ordinary leader, checks the expected team/role and Enterprise eligibility, and verifies the local metadata file exists. It does not save or activate SSO. It cannot verify that the server-only service-role credential is correct until provider registration runs.

The live test saves metadata, enables SSO and then requires it on the configured disposable team. Enforcement stays on after the run.

1. Open Settings with the ordinary leader session, save metadata and select **Test connection**.
2. Verify that returning from the provider leaves the original session intact with no link. Confirm the issuer and select **Enable company SSO**. Verify that ordinary access still works.
3. Sign in through the company link as the same leader. Verify the original user ID, leadership, team and canonical billing UUID.
4. Turn on **Require company SSO** and confirm. The original password session must receive `COMPANY_SSO_REQUIRED`. Turn the switch off, confirm **Make SSO optional** and verify that the original session works again. Require SSO once more before testing the employee.
5. Sign in as a new test employee. The harness pauses admission to verify the employee's identity and check that the pending session has no access. It records the employee's Supabase UUID in the checkpoint before forwarding the request. If any check fails, the harness aborts admission.
6. Verifies that leaving is rejected without changing membership.
7. Refreshes the employee session, removes it as the leader, and rejects both old tokens and a new refresh after removal.
8. Performs a fresh SAML login, checks rejoining as Member, and verifies the old session is still rejected.

The suite also checks the canonical Data API identity, disposable avatar authorization/signing, and the read-only billing function before and after removal. It removes its avatar fixtures after a successful run. Deploy `get-usage-billing` with its required `STRIPE_SECRET_KEY`: the preview's no-customer fixture can exercise admission without calling Stripe, but payments/subscriptions require a valid Stripe test key and separate acceptance.

Storage acceptance distinguishes new authorization from cached downloads. A real previously fetched avatar remained downloadable after removal: authenticated CDN responses can persist until JWT expiry, and browser caches are separate. Do not report this as immediate Storage revocation. The harness must reject uncached access and new signing while recording cached-download behavior; see the [storage limitation](../../docs/developer/ENTERPRISE_SSO.md#identity-and-session-contract).

Set `testMcp` to `true` in the ignored lab configuration to include MCP admission/denial and real PDF rotation/download checks. Enable MCP in OAuth mode using the same Supabase issuer/JWKS and accepted `authenticated` audience; use the deployment's intended scope policy. This tests bearer-token access, not an MCP client's interactive company-login experience.

No tokens, assertions, passwords, screenshots, videos, browser storage dumps or traces are included in the report. `result.json` contains only pass/fail steps, time and test identifiers. Console failure messages identify the stage; inspect the test environment when diagnosing a failure, keeping credentials out of shared logs.

The suite can be rerun against its own active connection using `checkpoint.json`. It refuses an unrelated active connection. Keep the checkpoint together with the IdP data and project. The employee ends as a Member; future runs remove and rejoin that same test employee. Do not assign real employees to the lab realm. Active reruns skip setup and activation; use a fresh disposable team/project to cover first-time setup.

If interrupted during employee admission, rerun with the same employee. The harness checks the saved UUID before allowing another admission and confirms it against the membership before removal. For an older checkpoint with only a local employee ID, the employee must still be in the test team so the harness can verify their UUID.

## Manual UI walkthrough

For a manual run, open **Settings → Workspace → Single Sign On**, save `.test-state/enterprise-sso/idp.xml`, and test as Keycloak `owner`. Confirm the issuer and enable SSO. In a private window, use the company link to sign in as `owner`. Return to Settings to require SSO. Try the same link as `employee` in another private window. Generated passwords are in `config.json`. See the [customer guide](https://github.com/Stirling-Tools/Stirling-Tools.github.io/blob/bf45c22608d606acc7f4f4c249552808ba8ed19c/docs/Cloud/Company-SSO.md).

For Entra, set `idp` to `entra`, configure a **test enterprise application** with the Entity ID/ACS from Supabase, assign distinct owner and employee test accounts, and download its federation metadata. Set `entraMetadataPath` to that file's absolute path, then run `configure`, `doctor` and `test`. The browser opens visibly and waits up to five minutes at each company-login step for you to complete Entra sign-in/MFA. It never asks for or stores an Entra password. The lab signs in to Stirling once with the leader's ordinary password before setup. Use a fresh test project/team when switching providers; an active connection cannot be overwritten.

## Additional release acceptance

On 15 December 2026, a leader signed in through Keycloak confirmed both policy changes. The original password session received HTTP 403 while SSO was required, HTTP 200 when SSO was made optional and HTTP 403 after enforcement resumed. Cancelling either dialog preserved the current policy. A fresh team showed one seat in use before and after trial activation. See the [SAML-01–09 requirements and evidence](../../docs/developer/ENTERPRISE_SSO.md#acceptance-requirements).

On 11 December 2026, real Keycloak/Supabase preview tests passed conversion, app/team access, joining, rejected leave, removal, refreshed-session denial and fresh rejoining. Settings UI replay also passed metadata upload/save, test and activation against an existing draft; the initial provider registration used the API. The expanded suite passed canonical Data API identity, avatar access, uncached Storage/new-signing denial, no-customer billing admission and MCP PDF rotation/download. Ordinary, unadmitted, removed and refreshed sessions were rejected across those authorization boundaries; cached-avatar behavior is recorded separately.

A separate live fixture check passed mid-ceremony expiry of a removed employee's rejoin: admission was blocked, the current owner could freshly sign in, password access and activation stayed denied, and restoring the exact trial allowed fresh rejoining without reviving the old session. The standard harness does not change entitlement or run this scenario. To repeat it, use only the disposable team, record its exact trial state, start SAML before expiring the trial, confirm admission is denied, test existing-member access, and restore the recorded state before checking renewal. A separate browser check also verified a brand-new join was blocked during expiry and succeeded after renewal. First-time existing-member conversion during expiry still needs live acceptance.

Release acceptance still needs an actual Entra tenant's assignment/MFA policies, a second existing member's conversion, Google/GitHub/email-code account proof, wrong-provider denial, invitations/self-removal, multiple tabs and the intended MCP client's login/refresh. Expiry must block new joins and rejoining while preserving existing members' SSO. Neither passing offline tests nor a Keycloak run proves Entra policy behavior.

Stop the IdP with `task e2e:company-sso:down`. This preserves its data and does not remove hosted accounts or turn off SSO. Restart it to regain access to the test company. Dispose of the dedicated Supabase project only when you no longer need the environment. `task e2e:company-sso:logs` reads the local IdP's recent logs.

## Harness checks

```sh
task e2e:company-sso:check
```

The check type-checks the harness and runs offline tests for targeting guards, metadata validation, SAML provider assertions, HTTP requests, billing responses, interrupted writes and employee admission. Verify live SAML login separately.

References: [Supabase SAML](https://supabase.com/docs/guides/auth/enterprise-sso/auth-sso-saml), [Auth SAML routes](https://github.com/supabase/auth/blob/v2.196.0/internal/api/api.go), [Keycloak container configuration](https://www.keycloak.org/server/containers).
