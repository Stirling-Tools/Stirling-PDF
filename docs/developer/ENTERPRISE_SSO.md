# Enterprise SAML sign-in

Enterprise SaaS teams can set up SAML with Microsoft Entra ID or another SAML 2.0 provider. Deploy the [companion migration and edge functions](https://github.com/Stirling-Tools/Stirling-PDF-SaaS/pull/351) before this backend. Real Entra assignment and MFA still need acceptance testing.

## Acceptance requirements

| ID | Expected behavior |
| --- | --- |
| SAML-01 | An eligible team leader can test SAML in **Settings → Workspace → Single Sign On** without linking an account or replacing their session. Only that leader can confirm and enable the tested revision. |
| SAML-02 | Activation links the leader. Existing members with matching emails must prove both identities and confirm the link. Preserve the original account, role, billing and data ownership. |
| SAML-03 | The company link works immediately. Stirling staff can assign exact work email domains. New employees join the mapped team as Members without creating a personal team. |
| SAML-04 | Only a leader signed in with the team's SSO can change policy while Enterprise is active. Both directions require confirmation of the current revision. Requiring SSO blocks ordinary browser sessions across Java, Data API, Storage, billing and MCP. API keys and MCP OAuth grants keep working. Making SSO optional preserves the provider and links. |
| SAML-05 | Managed members cannot leave, remove themselves, delete their account or switch teams through an invitation. |
| SAML-06 | Leader removal blocks old and refreshed sessions, including after rejoining. A fresh IdP login may rejoin as a Member while Enterprise is active. See the Storage cache limits below. |
| SAML-07 | Expiry blocks setup and new joins or rejoins, even during a login. Existing members keep their sign-in policy and can still link accounts. Renewal restores joining. |
| SAML-08 | Both setup guides cover provider values, a stable identity and email, assignment, XML export, the company link and optional work email routing. Switching or closing a guide preserves the draft. Active settings show assigned domains or how to request one. |
| SAML-09 | A new team counts its owner's seat. Unlimited teams show seats in use without a purchase button. |
| SAML-10 | The desktop cloud login screen offers company SSO by work email or company link. A desktop app provisioned with the company sign-in link offers only that company's SSO and withholds the app until the server admits the session. |

Directory sync, a revoked-user list and enterprise OAuth2/OIDC are outside this MVP. Leaders must remove IdP application access when removing a member. Certificate rotation and recovery remain support-assisted.

See the [customer guide](https://github.com/Stirling-Tools/Stirling-Tools.github.io/blob/436fd9a7fbf43bcb72a267b80a150b40df822dbd/docs/Cloud/Company-SSO.md) for provider setup, sign-in and rollout.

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

Previously fetched avatars can remain available after removal. Supabase caches authenticated downloads until JWT expiry. A CDN purge can take up to 60 seconds and does not clear browser caches. Signed-URL caches can also outlive token expiry. This MVP denies new origin authorization and signing, but does not promise immediate revocation of cached avatars or downloaded copies. Sensitive files requiring immediate revocation need a separate download path that checks current membership before serving bytes. See [Supabase Smart CDN](https://supabase.com/docs/guides/storage/cdn/smart-cdn) and [private-file access after removal](https://supabase.com/kb/troubleshooting/storage-private-bucket-files-still-accessible-after-remove-access-or-logout).

## Company SSO on desktop (SAML-10)

**Continue with company SSO** on the desktop cloud login screen accepts a work email, once its [domain is assigned](#assign-a-work-email-domain-saml-03), or the company sign-in link.

### Lock the app to one company

Copy the **Company sign-in link** from **Settings → Workspace → Single Sign On** and supply it when deploying the desktop app.

| Deployment | Setting |
| --- | --- |
| Windows MSI, including Intune | `STIRLING_COMPANY_SSO_URL="https://<app>/company-sso?connection=<id>"` |
| `stirling-provisioning.json` on any platform | `"companySsoUrl": "https://<app>/company-sso?connection=<id>"` |

For example, the Intune install command line:

```bat
msiexec /i Stirling-PDF.msi /qn ALLUSERS=1 STIRLING_COMPANY_SSO_URL="https://<app>/company-sso?connection=<id>"
```

The link implies `cloudOnly` and `requireSignIn`, and cannot be combined with a self-hosted server URL. It stays in force across updates. Clear it with `STIRLING_COMPANY_SSO_URL=none` or an empty `companySsoUrl`. The installer rejects an invalid link.

Sign-in runs in the system browser, so the identity provider's MFA and device policies apply. The app reads only the connection ID and always uses the Stirling Cloud address it was built with. A session from another sign-in method or another company is not accepted, including one stored before the policy arrived. Members whose work email already has a Stirling account are sent to the company page once to connect it.

The app enforces this policy on the device. Also select **Require company SSO** to block other sign-in methods on the server. Desktop versions without company sign-in lose access to Stirling Cloud when SSO is required, so update every device first.

## Deployment and review

Use the [enterprise SaaS SAML lab](../../testing/enterprise-sso/README.md) for a repeatable Keycloak environment and real browser acceptance script. It checks the live Supabase metadata, original-owner conversion, activation, team admission, removal and refresh, and can also pause for an Entra test application's sign-in/MFA.

The sign-in switch leaves API keys and MCP OAuth grants unchanged. A key still requires an enabled account. MCP checks the Supabase issuer, signature, audience and account binding. Its existing scope configuration stays in effect. Connected apps use the bound account’s own key for local tools. Only MCP accepts OAuth tokens with a `client_id`. A grant for a linked SAML identity requires current membership in the connected team. An ordinary browser token cannot bypass required SSO at MCP. An admitted SAML browser token keeps its scopes and is forwarded only to allowlisted local PDF tools, with admission checked again after removal and rejoining. Self-hosted MCP retains its configured username mapping and API-key behavior.

For SaaS MCP, configure the Supabase issuer and JWKS. Every token must match the MCP resource ID or an accepted MCP audience. Ordinary sessions and connected apps can use an MCP audience that differs from `app.supabase.expected-aud`. Company SAML sessions must include `authenticated` in the audience. SAML browser tokens forwarded to the web API must also match its configured audience. Test the intended client's OAuth consent and renewal flow in staging. A connected app has its own OAuth session and does not need the browser's SAML session ID.

1. Apply `20261217000000_company_sso.sql` from the companion PR **before deploying this backend**, even while setup is disabled: enforcement queries the tables on ordinary authenticated requests. The migration refuses to replace a different PostgREST pre-request hook; compose existing policy explicitly if present. Preserve its grants and search-path restrictions. The backend database role reads `auth.saml_providers` for the issuer, `auth.sso_providers` (`id`, `resource_id`, `disabled`), `auth.sso_domains` (`domain`, `sso_provider_id`) for email routing, and `auth.users` (`id`, `deleted_at`) and `auth.identities` to verify accounts. Rebuild disposable previews using the earlier two migrations or reconcile their schema before testing. The settings API never returns the metadata XML.
2. Deploy the companion billing/procurement/deletion edge functions. Shared dependency changes require redeploying every function that imports them. Follow the companion deployment note.
3. Enable SAML on the Supabase project, set the Site URL to the web app root for provider errors, configure allowed `/company-sso` redirect URLs for the actual application origin/base path, and keep default social/email sign-in available for conversion proof. Use an ES256 or RS256 project signing key published by that project's JWKS. Configure both the web API and MCP with the project's issuer and set each service's accepted audience as described above. The email template used for existing-account verification must include `{{ .Token }}` so users can enter a code in the same tab.
4. Supply a server-only Supabase service-role credential and enable the company SSO rollout switch. Teams qualify through their existing Enterprise trial or commercial access period; no team-ID list is needed. Never expose the credential through `VITE_*`. Staff can [assign a work email domain](#assign-a-work-email-domain-saml-03) without a server restart.
5. Configure ingress rate limits for `/api/v1/company-sso/discover`, `/start`, `/complete` and provider administration. Public start creates a ten-minute attempt; upstream Supabase limits alone do not bound application database writes. Keep request bodies and bearer credentials out of request logging.
6. Run the staging acceptance cases below with a pilot Enterprise team before enabling setup in production.

Example Spring configuration (the secret is supplied by the deployment environment):

```yaml
app:
  company-sso:
    enabled: true
    service-role-key: ${SUPABASE_SERVICE_ROLE_KEY}
```

Production SAML uses `auth.stirling.com`. Keep the project URL as the JWT issuer. If an Entra application was configured with `*.supabase.co`, update both **Identifier (Entity ID)** and **Reply URL (ACS)** under **Single sign-on → Basic SAML Configuration** to match the [production metadata](https://auth.stirling.com/auth/v1/sso/saml/metadata). Save and start a new test from Stirling. Preview and staging projects use their own URLs.

### Assign a work email domain (SAML-03)

The company link works immediately for every SAML provider. Uploading XML, testing and enabling SSO never register a domain. This also applies to self-service Enterprise trials.

1. Confirm the exact work domain and workspace with the known sales contact. Ask for the **Company sign-in link**. Never assign shared mail domains. Each subdomain needs its own entry.
2. In the intended project's Supabase SQL editor, look up the `connection` UUID from the link. Check the team against the deal and the issuer against the customer's provider. Stop if either differs or the query returns no row.

```sql
select c.team_id, c.provider_id, s.entity_id
from stirling_pdf.company_sso_connections c
join auth.saml_providers s on s.sso_provider_id = c.provider_id
where c.id = '<connection-uuid>' and c.active;
```

3. With an authorized staff Supabase login, substitute the **provider_id** from the query and the target project reference below. Check the confirmation prompt. [Adding a domain](https://supabase.com/docs/reference/cli/supabase-sso-update) preserves any others. If another provider already has the domain, stop and verify both workspaces before making any changes.

```sh
npx supabase@3.7.0 sso update <provider-id> --add-domains example.com --remote=<project-ref>
```

4. Refresh **Workspace → Single Sign On** and check the list under **Work email sign-in**. From a signed-out browser, select **Continue with company SSO**, enter a work email and check the intended sign-in page opens. The domain only routes sign-in. Membership still requires authentication with the mapped provider.

To undo just the mapping, repeat the command with `--remove-domains example.com`. Verify the email lookup falls back to the company link. The connection, existing accounts and sign-in policy remain intact.

### Rollback after a team requires SSO

The rollout switch stops new ceremonies. It cannot enforce SSO on an older backend. Before requiring SSO, retain a known-good build that enforces the browser session policy across web and MCP. Remove older replicas from every route, including direct and internal tool URLs.

If a deployment fails, drain the affected replicas and route traffic only to a build with enforcement. If none is available, close those routes until a compatible build is restored. Preserve the migration, pre-request hook, Storage rules, edge functions and policy records. Before reopening, check every replica with a team that requires SSO. Verify that an ordinary browser session is denied, an admitted SAML session works, and valid personal API keys and MCP OAuth grants retain their usual access.

### Certificate rotation

Before enabling this for customers, define operator recovery and certificate rotation. A follow-up should compare the provider issuer, endpoints and trust settings, validate replacement keys independently and verify a login signed by the new key before retiring the old one. Treat a different provider as a separate migration that preserves users, roles and billing.

### Release checks

Run the [SAML lab](../../testing/enterprise-sso/README.md) against the disposable preview before rollout. Also verify Entra application assignment and MFA with a real tenant, account proof by social sign-in and email code, and the intended desktop MCP client's consent and refresh flow. A Keycloak test cannot establish an Entra tenant's policies.
