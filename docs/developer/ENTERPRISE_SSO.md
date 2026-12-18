# Enterprise company SSO — draft implementation

Enterprise SaaS teams can set up SAML with Microsoft Entra ID or another SAML 2.0 provider. Deploy the [companion migration and edge functions](https://github.com/Stirling-Tools/Stirling-PDF-SaaS/pull/351) before this backend. Real Entra assignment and MFA still need acceptance testing.

## Acceptance requirements

These IDs define the enterprise SAML MVP and connect review findings and test evidence to the agreed behavior. A passing unit test is not evidence of a completed live-provider scenario.

| ID | Required behavior | Acceptance evidence |
| --- | --- | --- |
| SAML-01 | Only eligible leaders can configure SSO under **Settings → Workspace → Single Sign On**. Testing must leave the original session intact. Only the leader who tested the current revision may confirm and enable it. | UI and service tests cover pending identity, stale revisions, leadership, confirmation and enabling without an extra Stirling login. |
| SAML-02 | After SSO, members verify the account on this team with the same email and confirm the link. Proof of both accounts preserves the original user, role, billing and data ownership. The setup leader links the tested identity at activation. | Member email and proof tests, owner ID, role and canonical UUID assertions. |
| SAML-03 | Company sign-in admits employees to the mapped team as Members and continues into a usable authenticated app without creating a personal team. | Automatic callback admission, session installation and authenticated team assertions. |
| SAML-04 | Only a leader signed in through the team's live SAML connection with active Enterprise access can change enforcement. Both directions need confirmation and the current revision. Requiring SSO blocks ordinary browser sessions across Java, Data API, Storage, billing and MCP. API keys and MCP OAuth grants keep working under their existing rules. Making it optional preserves the provider and all identity links. | Policy and API tests plus browser checks for cancellation, denial and restoration. Cached Storage bytes retain the limits below. |
| SAML-05 | Managed members cannot leave, remove themselves, delete their account or escape through an invitation. | Team/deletion tests; live rejected leave with membership preserved. |
| SAML-06 | Leader removal denies old/refreshed sessions at authorization boundaries, including new Storage operations. A fresh IdP-authorized login may rejoin as a Member while Enterprise is active. Previously fetched bytes cannot be immediately revoked. | Live Java/Data API/uncached Storage/signing/billing/MCP denial passed for old and refreshed sessions, including after fresh rejoining. Cached authenticated avatars remained downloadable as documented below. |
| SAML-07 | Enterprise expiry blocks setup and new joins/rejoins, including an in-flight callback, while preserving current members' required SSO and conversion. Renewal restores joining. | Live mid-ceremony rejoin denial, existing-owner fresh SSO, ordinary-login/activation denial and renewal passed. A live trial expiry blocked a new employee during sign-in and renewal restored admission. First-time existing-member conversion across expiry has service-test coverage only. |
| SAML-08 | The setup uses standard enterprise SAML compatible with Entra, documents prerequisites and gives actionable setup/callback errors. | Real Keycloak browser flow plus Entra assignment/MFA acceptance before release. |
| SAML-09 | Creating a team must reserve its owner's seat. Unlimited teams show seats in use without a purchase button. | Team creation and portal tests, plus a fresh account before and after trial activation. |

Directory sync, a revoked-user list, desktop company login and enterprise OAuth2/OIDC are outside this MVP. Leaders must remove IdP application access when removing a member. Certificate rotation and recovery remain support-assisted.

## User stories and surfaces

| User story | Surface and intended result |
| --- | --- |
| A leader creates an ordinary account, then configures SSO | Settings → Workspace → Single Sign On. An active Enterprise trial or commercial access period unlocks setup automatically. Copy the Entity ID and ACS URL into Entra, upload metadata XML, save a draft. |
| The leader tests a draft | **Test connection** verifies the work identity without binding it, admitting its session or replacing the Stirling session. Sign out of the identity provider before using **Test again** with another account. Starting another test or uploading replacement XML for processing invalidates prior confirmation, even if the provider update fails. Retry the save and test again. |
| The leader enables SSO | Confirm the provider, then select **Enable company SSO**. The server binds the tested identity to the leader and enables company login atomically. Existing sign-ins keep working. Membership becomes managed. |
| A leader changes the sign-in policy | Sign in with company SSO, toggle **Require company SSO** and confirm. Cancelling keeps the current policy. Making it optional restores previous sign-in methods without creating passwords for SSO-only users. |
| A new employee joins | Open the company link and authenticate with its assigned SAML application. Successful admission opens the mapped team directly as a Member while Enterprise access is active. Admission and seat consumption commit together; active Enterprise teams have no seat cap. No personal team is created during this ceremony. |
| An existing team member converts | Sign in with SSO first. A matching email prompts verification of the existing team account and explicit confirmation. Cancelling discards the attempt. Different-email migration is deferred. An unrecognised work email can create a separate member, so check addresses before rollout. |
| An employee uses ordinary login after SSO becomes required | Editor and portal API responses send them to company sign-in. **Sign out and switch accounts** ends this browser session and returns to ordinary login. The team's SSO policy still applies. |
| A leader removes a member | Users explains that the leader must also remove IdP application access. Removal invalidates admitted SAML sessions through the membership ID. The former team no longer controls ordinary access to the original account. A later fresh company login can rejoin from a personal workspace as a Member. If another team is active, resolve that membership first. A former employer cannot switch the account out of that team. |
| An employee tries to leave | Leave is hidden; leave and self-removal APIs reject the action. Invitations cannot move managed accounts out of the company. Managed account self-deletion is rejected by the edge function. |
| A company needs certificate maintenance or recovery | [Supabase checks the issuer on updates](https://github.com/supabase/auth/blob/9d6c7e76c4e3c4606ade700d8024a392bbb77884/internal/api/ssoadmin.go#L298-L306). A draft can only accept replacement metadata with the same Entity ID. Once SSO is enabled, Stirling blocks changes to the connection. Contact support before changing the provider or rotating a live certificate. |
| Enterprise access expires | Setup, policy changes and new joins are blocked. Existing members can still sign in or connect their original account. The current sign-in policy stays in effect. |

Only the SaaS web application has the sign-in ceremony. Desktop company login, directory sync, group-based roles, SCIM, IdP-initiated login without a browser attempt, multiple connections per team and self-service active-provider rotation are outside this draft.

SSO uses `EnterpriseEntitlementService`, the same uncached access check as Enterprise processing and seat admission. Active trials, paid access and valid payment-pending access periods qualify; a procurement stage or quote alone does not. New membership admission rechecks entitlement when the callback completes, including when a removed member tries to rejoin. Expiry does not disable an active connection or fall back to ordinary authentication. The global rollout switch remains operator-owned; there is no per-team SSO eligibility list.

### Proposed follow-up for SAML-02 and SAML-04

**Undo setup** could return an optional connection to the start of setup after the leader proves they can still sign in independently. The server would need to verify that the leader owns the only binding and no other employee has used the connection, then invalidate outstanding attempts and SSO sessions while preserving the original account, team, roles and data. The displayed count alone cannot establish those conditions. Required SSO and connections used by other members would remain support-assisted. This draft provides no self-service reset.

## Identity and session contract

Use a persistent NameID with a stable, non-reassigned value. Supply email in a separate claim. Supabase stores the SAML subject in the scoped `auth.identities.provider_id`. New bindings reject missing and email-shaped subjects, including at activation of an older test. This check cannot prove an opaque identifier will stay stable. Never change a live mapping without a migration plan. A changed work email can still display its original value.

Supabase SAML accounts are separate from ordinary accounts, even when their emails match. The application stores a binding from the company auth UUID to the existing local user. The existing `users.supabase_auth_id` remains the canonical billing and ownership UUID. New employees use their company auth UUID as their canonical identity.

Conversion preserves an account already in the target team. An employee's separate personal-team or other-team account cannot be automatically moved into it; membership must be resolved before conversion. The leader's own Enterprise team becomes company-managed at activation.

The server checks leadership and Enterprise access at every setup action. Test receipts have no membership ID, so the test login can never become an admitted session. The pending subject and email belong to the latest draft revision. Confirmation includes the connection ID and revision to protect against stale tabs. The browser discards the test credentials on return. An unattended leader session can still configure a provider. Additional verification of the leader's Stirling login is deferred.

Connecting an existing member to an already active provider still requires primary authentication within five minutes. Token refresh or MFA alone does not renew that proof. Browser attempts expire after ten minutes, are stored as SHA-256 hashes, bind the connection revision and any original account proved at the start, and are consumed once. A returned SAML session must contain the exact provider UUID in signed `amr`, with a fresh SAML authentication timestamp. The server scans all AMR entries, including when MFA is first.

The browser holds company and original credentials in separate tab-scoped clients. It installs the company session as the normal application session only after explicit server admission. Callback retries share a single authorization-code exchange. Neither `app_metadata.provider`, email domains, query parameters nor a list of linked identities authorizes a company session.

Each admitted Supabase `session_id` is recorded against a specific membership ID. Removing that membership denies subsequent authorization checks; cached Storage responses have the limits below. A refresh or old session cannot recreate membership, including after rejoining. These records are consumed-login receipts, not a revoked-user list. A new successful SAML authentication may rejoin while Enterprise access is active; the IdP is the authority for future identity eligibility. Receipt retention must outlast the maximum possible Supabase session lifetime; do not prune them while their sessions could still refresh.

Membership removal does not cancel a sign-in already authenticated at the IdP but not yet admitted to Stirling. That ceremony can finish before its ten-minute attempt expires. Remove IdP application access first to prevent further sign-ins; this MVP has no directory sync or pending-login revocation.

Java resolves the canonical user before provisioning or authorizing requests. Supabase's PostgREST pre-request hook validates admission and maps the transaction's subject to the canonical UUID for existing RPCs and RLS. The signed token itself is unchanged. Storage has separate restrictive admission and canonical avatar policies because PostgREST hooks do not cover Storage. Billing edge functions call a user-scoped admission RPC before service-role queries. This repository has no company Realtime integration: any future Realtime publication must enforce equivalent RLS rather than relying on the pre-request hook.

The live removal test exposed a Storage limitation: a previously fetched authenticated avatar remained downloadable from the CDN after Java/Data/MCP denied access. Supabase caches authenticated downloads until JWT expiry; a CDN purge can take up to 60 seconds and does not clear browser caches. Signed-URL caches can also outlive token expiry. This MVP denies new origin authorization and signing, but does not promise immediate revocation of cached avatars or downloaded copies. Sensitive files requiring immediate revocation need a separate download path that checks current membership before serving bytes. See [Supabase Smart CDN](https://supabase.com/docs/guides/storage/cdn/smart-cdn) and [private-file access after removal](https://supabase.com/kb/troubleshooting/storage-private-bucket-files-still-accessible-after-remove-access-or-logout).

## OAuth2 / OIDC findings (7 October 2026)

Supabase supports custom OAuth2 and OIDC providers. The same settings, conversion and team-admission experience is feasible, but the secure backend is not the same as SAML:

| Question | Finding |
| --- | --- |
| Can Supabase register a custom provider? | Yes. Its custom-provider admin interface supports OAuth2 and OIDC configuration. OAuth2 alone is not a standardized identity assertion; prefer OIDC for enterprise authentication. |
| Does the resulting session identify the provider used? | Current Auth source adds the provider UUID to SAML AMR. OAuth AMR records `oauth` without equivalent per-session provider evidence. Account metadata and linked identities cannot fill this gap. |
| Could server-owned PKCE establish the provider? | Potentially. Auth's internal `auth.flow_state` records provider type, user and PKCE challenge before exchange. A server-owned verifier plus an atomic, verified exchange could bind a session. This is an internal schema dependency, not a documented hosted integration contract. It is not implemented here. |
| Is custom-provider email linking isolated by company? | The source defaults OAuth providers to a shared email-linking domain. An arbitrary customer issuer must not be allowed to claim another customer's email and obtain its account before our conversion checks run. |
| Is there a Supabase isolation mechanism? | Auth source has experimental `ProviderLinkingDomains` configuration. No documented hosted Management API or custom-provider field was found to configure that isolation. Hosted availability remains unconfirmed. |

Consequently, this draft enables SAML only. Before enabling arbitrary enterprise OIDC, establish provider-isolated account linking on the actual hosted project, a supported way to prove the provider for each admitted session, and tests for cross-tenant email assertions, code replay, refresh, removal and original-account preservation. A generic Microsoft social-login button does not establish these company boundaries.

Primary references:

- [Supabase custom OAuth2/OIDC providers](https://supabase.com/docs/guides/auth/custom-oauth-providers)
- [Supabase SAML SSO](https://supabase.com/docs/guides/auth/enterprise-sso/auth-sso-saml)
- [Supabase identity linking](https://supabase.com/docs/guides/auth/auth-identity-linking)
- [Auth session/AMR source](https://github.com/supabase/auth/blob/master/internal/models/sessions.go)
- [Auth linking-domain source](https://github.com/supabase/auth/blob/master/internal/models/linking.go)
- [Auth experimental configuration](https://github.com/supabase/auth/blob/master/internal/conf/configuration.go)
- [Auth flow state](https://github.com/supabase/auth/blob/master/internal/models/flow_state.go) and [PKCE exchange](https://github.com/supabase/auth/blob/master/internal/api/token.go)
- [Hosted Auth configuration API](https://supabase.com/docs/reference/api/v1-update-auth-service-config)
- [Data API protection and hook scope](https://supabase.com/docs/guides/api/securing-your-api)

Source-level findings are observations of current code, not promises of a stable Supabase API.

## Deployment and review

Use the [enterprise SaaS SAML lab](../../testing/enterprise-sso/README.md) for a repeatable Keycloak environment and real browser acceptance script. It checks the live Supabase metadata, original-owner conversion, activation, team admission, removal and refresh, and can also pause for an Entra test application's sign-in/MFA.

The sign-in switch leaves API keys and MCP OAuth grants unchanged. A key still requires an enabled account. MCP checks the Supabase issuer, signature, audience and account binding. Its existing scope configuration stays in effect. Connected apps use the bound account’s own key for local tools. Only MCP accepts OAuth tokens with a `client_id`. A grant for a linked SAML identity requires current membership in the connected team. An ordinary browser token cannot bypass required SSO at MCP. An admitted SAML browser token keeps its scopes and is forwarded only to allowlisted local PDF tools, with admission checked again after removal and rejoining. Self-hosted MCP retains its configured username mapping and API-key behavior.

For SaaS MCP, configure the Supabase issuer and JWKS. All tokens must satisfy both the MCP audience check and any configured `app.supabase.expected-aud` restriction. For ordinary sign-in, a custom audience accepted by both is sufficient. Company SAML sessions must also include `authenticated` in the audience. Test the intended client's OAuth consent and renewal flow in staging. A connected app has its own OAuth session and does not need the browser's SAML session ID.

1. Apply `20261217000000_company_sso.sql` from the companion PR **before deploying this backend**, even while setup is disabled: enforcement queries the tables on ordinary authenticated requests. The migration refuses to replace a different PostgREST pre-request hook; compose existing policy explicitly if present. Preserve its grants and search-path restrictions. The backend database role reads `auth.saml_providers` for the issuer, `auth.sso_providers` (`id`, `resource_id`) to recover a provider after an interrupted save, and `auth.users` (`id`, `deleted_at`) and `auth.identities` to verify accounts. Rebuild disposable previews using the earlier two migrations or reconcile their schema before testing. The settings API never returns the metadata XML.
2. Deploy the companion billing/procurement/deletion edge functions. Shared dependency changes require redeploying every function that imports them. Follow the companion deployment note.
3. Enable SAML on the Supabase project, set the Site URL to the web app root for provider errors, configure allowed `/company-sso` redirect URLs for the actual application origin/base path, and keep default social/email sign-in available for conversion proof. Use an ES256 or RS256 project signing key published by that project's JWKS; the Java and MCP verifiers must use the matching issuer and audience. The email template used for existing-account verification must include `{{ .Token }}` so users can enter a code in the same tab.
4. Supply a server-only Supabase service-role credential and enable the company SSO rollout switch. Teams qualify through their existing Enterprise trial or commercial access period; no team-ID list is needed. Never expose the credential through `VITE_*`. Optional discovery domains must be verified by the operator before adding them. Without discovery, the company link still works.
5. Configure ingress rate limits for `/api/v1/company-sso/discover`, `/start`, `/complete` and provider administration. Public start creates a ten-minute attempt; upstream Supabase limits alone do not bound application database writes. Keep request bodies and bearer credentials out of request logging.
6. Run the staging acceptance cases below with a pilot Enterprise team before enabling setup in production.

Example Spring configuration (the secret is supplied by the deployment environment):

```yaml
app:
  company-sso:
    enabled: true
    service-role-key: ${SUPABASE_SERVICE_ROLE_KEY}
    verified-domains:
      "[example.com]": 123
```

### Rollback after a team requires SSO

The rollout switch stops new ceremonies. It cannot enforce SSO on an older backend. Before requiring SSO, retain a known-good build that enforces the browser session policy across web and MCP. Remove older replicas from every route, including direct and internal tool URLs.

If a deployment fails, drain the affected replicas and route traffic only to a build with enforcement. If none is available, close those routes until a compatible build is restored. Preserve the migration, pre-request hook, Storage rules, edge functions and policy records. Before reopening, verify that an ordinary session and personal key for a required team are denied and that an admitted SAML session works on every replica.

### Certificate rotation

Before enabling this for customers, define operator recovery and certificate rotation. A follow-up should compare the provider issuer, endpoints and trust settings, validate replacement keys independently and verify a login signed by the new key before retiring the old one. Treat a different provider as a separate migration that preserves users, roles and billing.

Earlier single-step acceptance runs used a disposable Keycloak tenant and hosted Supabase. The current [SAML lab](../../testing/enterprise-sso/README.md) checks draft testing, optional SSO and enforcement separately.

On 18 December 2026, a Keycloak owner on a team requiring SSO created a temporary personal API key, rotated a PDF and revoked the key. Reuse returned HTTP 401. A temporary OAuth client completed Stirling consent and the PKCE exchange on the hosted preview. Both the initial and refreshed grants rotated and downloaded a PDF through MCP. The web API rejected both grants. The test revoked the grant and deleted the client. An admitted SAML browser session also passed MCP, while a password session was denied.

On 16 December 2026, a fresh Keycloak realm passed setup through automatic admission, policy changes, removal and rejoining with the MCP checks enabled. In two additional realms, changing the email preserved the same member and seat with a persistent NameID. A new email-shaped subject was rejected before provisioning. The original linked identity could still sign in. A missing email claim returned to the running app with guidance. Chromium and Firefox picked up a leader's second-tab sign-in without a reload. Mobile WebKit kept explicit proof for linking.

On 15 December 2026, a separate Keycloak team passed both policy changes and both cancellation paths. The original session regained access when SSO became optional and lost access when enforcement resumed. The connection and account links stayed intact. The local demo also reproduced a missing owner seat before SSO setup. New accounts reserve that seat before membership is saved. Existing counts need a separate reconciliation against memberships, invitations and linked instances.

On 11 December 2026, the real Keycloak → hosted Supabase preview → local SaaS flow passed owner conversion, mapped-team access, employee joining, rejected leave, removal, refresh denial and fresh rejoining without reviving the old session. A separate settings UI replay passed metadata upload/save, connection test, activation and company-link display; it updated an existing draft whose initial provider registration used the API. No production project was changed.

The expanded live boundary suite passed canonical Data API identity and avatar access, new Storage authorization/signing, read-only billing admission, and MCP PDF rotation/download. Ordinary, unadmitted and removed sessions were denied, including tokens refreshed before/after removal and old sessions retried after rejoining. Cached-avatar access is an explicit limitation, not a passing immediate-revocation check.

A separate live expiry check expired the disposable team's trial after its removed employee authenticated at Keycloak but before admission. Completion returned `ENTERPRISE_REQUIRED` without creating membership. The existing owner could freshly sign in while expired; ordinary login and activation remained denied, and SSO stayed required. Restoring the exact trial allowed a fresh rejoin as Member without reviving the old session. This covered rejoining, not a brand-new employee or first-time conversion during expiry; it is not part of the standard committed harness.

Local validation passed 1,680 SaaS backend tests, the full frontend gate (10,546 tests), SaaS frontend typecheck and 411 companion edge tests. Eight repository-wide backend Windows path/process and symlink failures are recorded in the draft PR separately from SSO results.

The preview billing worker uses a deliberately nonfunctional Stripe test-key placeholder solely to start its authorization handler. The no-customer fixture checks admitted versus rejected sessions, not Stripe payments or subscriptions. Full billing acceptance needs a valid Stripe test key and test customer/subscription.

Release acceptance still requires an actual Entra tenant with application assignment and MFA; Keycloak does not validate those policies. Password proof was tested live; Google/GitHub and email-code proof were not. Also test a second existing member, brand-new admission and first-time conversion across expiry, another provider, simultaneous/expired/cancelled attempts, preserved wallets and team resources, and the intended desktop MCP client’s consent and refresh experience.

See the [customer guide](enterprise-sso-user-guide.md) and [documentation site PR](https://github.com/Stirling-Tools/Stirling-Tools.github.io/pull/164).
