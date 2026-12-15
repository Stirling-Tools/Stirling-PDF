# Enterprise SSO UI review

Visual review for [PR #8401](https://github.com/Stirling-Tools/Stirling-PDF/pull/8401), updated 15 December 2026. The implementation follows [SAML-01–08](ENTERPRISE_SSO.md#acceptance-requirements) and the [customer guide](enterprise-sso-user-guide.md).

The main changes are consistent sign-in controls, a clear order for account verification, three setup steps, and explicit explanations where company policy makes an action unavailable. Optional guidance uses Stirling info tooltips instead of subtitles. The activation button names the team-wide change. Membership restrictions and errors remain visible.

## Screenshot provenance

The Workspace screenshot shows the running SaaS app with a lab account and synthetic SAML settings. The other screenshots use the actual React components in an isolated review host with synthetic data. The screenshots contain no customer records, credentials or SAML assertions.

- Most original screenshots use `62b7f772c90`. The main login comparison uses `78d65cd9f99`, the five-minute prompt uses `4fcdc5c97c8` and the empty picker after saving uses `e7e280ec7cf`.
- Updated screenshots use the components included with this document. The Workspace view is 1,280 CSS pixels wide. Other desktop views are approximately 1,091 pixels wide and narrow views are 355 pixels wide. Click an image to inspect it at full size.

## Sign-in from the application — SAML-03, SAML-08

The company option now shares the width, height, spacing and icon treatment of the other sign-in methods.

| Before | After |
| --- | --- |
| ![Small, isolated company SSO button](enterprise-sso-ui/before-login.jpg) | ![Company SSO aligned with the other sign-in options](enterprise-sso-ui/after-login.jpg) |

## Company sign-in — SAML-03, SAML-08

The public company route uses the existing authentication shell and brand treatment. Work-email discovery, existing-account connection and returning to ordinary sign-in have distinct controls. Optional explanation is available from the info icon.

| Before | After |
| --- | --- |
| ![Original company sign-in form](enterprise-sso-ui/before-company-login.jpg) | ![Company sign-in in the shared authentication shell](enterprise-sso-ui/after-company-login.jpg) |

## Existing-account connection — SAML-02

Verification now appears before the company sign-in action. Password, social sign-in and email-code options preserve the existing dual-proof flow. Email-code controls expand on demand. Company discovery has its own email field, so editing the existing-account email cannot redirect discovery to the wrong company. This verification applies to existing members connecting after the team requires SSO.

| Before | After |
| --- | --- |
| ![Original account conversion with verification below company sign-in](enterprise-sso-ui/before-account-conversion.jpg) | ![Existing-account verification before company sign-in](enterprise-sso-ui/after-account-conversion.jpg) |

## Confirming company membership — SAML-02, SAML-03, SAML-05

The company identity and managed-membership restriction remain visible before admission. Completion names the destination team and provides a single continuation action.

| Before | After |
| --- | --- |
| ![Original company admission confirmation](enterprise-sso-ui/before-company-confirm.jpg) | ![Company admission confirmation with consistent controls](enterprise-sso-ui/after-company-confirm.jpg) |

<details>
<summary>Successful completion</summary>

![Successful admission to Acme Design](enterprise-sso-ui/after-company-success.jpg)

</details>

## Self-service setup — SAML-01, SAML-08

Team leaders open **Settings → Workspace → Single Sign On**. The page has one title. Setup actions align to the right on desktop and wrap on narrow screens. Existing links and SAML callbacks still use `/settings/identity`.

![Single Sign On under Workspace with the issuer and right-aligned controls](enterprise-sso-ui/after-settings-workspace.jpg)

The setup guide opens on demand with separate instructions for Microsoft Entra ID and other SAML providers. Each field has a Stirling tooltip. After saving, the provider’s issuer and **Replace XML** appear in place of the empty picker. The issuer comes from the provider registered in Supabase and survives a refresh.

| Previous draft | Saved draft |
| --- | --- |
| ![The empty file picker after a successful save](enterprise-sso-ui/before-settings-start.jpg) | ![Saved issuer and Replace XML button](enterprise-sso-ui/after-settings-start.jpg) |

**Test and link my account** opens the provider directly. Step 2 shows the account link and each completed check. A linked leader sees **Test again** without another Stirling sign-in. The leader can then select **Require SSO for this team** to require SSO immediately. The Stirling tooltip beside **Team sign-in** explains what this means for members. Selecting a replacement file hides the test results while preserving the account link. Saving a replacement requires a new test.

| Before | After |
| --- | --- |
| ![Original tested SAML configuration](enterprise-sso-ui/before-settings-tested.jpg) | ![Three setup steps with optional guidance in tooltips](enterprise-sso-ui/after-settings-tested.jpg) |

<details>
<summary>Dark mode, provider guide, keyboard help and leader test results</summary>

| Saved metadata | Replacement awaiting save |
| --- | --- |
| ![Saved issuer in dark mode](enterprise-sso-ui/after-settings-saved-dark.jpg) | ![Pending file with testing disabled until saved or cleared](enterprise-sso-ui/after-settings-replacing-dark.jpg) |

| Team sign-in after testing | Keyboard help for team sign-in |
| --- | --- |
| ![Completed checks and one activation action in dark mode](enterprise-sso-ui/after-settings-tested-dark.jpg) | ![Team sign-in tooltip explaining the effect on members](enterprise-sso-ui/after-settings-activation-tip.jpg) |

![Expanded Microsoft Entra ID instructions](enterprise-sso-ui/after-settings-guide.jpg)

![What linking your account means before the provider test](enterprise-sso-ui/after-settings-link-tip.jpg)

![Metadata requirements in the Stirling tooltip on keyboard focus](enterprise-sso-ui/after-settings-tooltip.jpg)

![A missing email claim is flagged beside the test results](enterprise-sso-ui/after-settings-result.jpg)

</details>

## Active connection and expired access — SAML-05, SAML-06, SAML-07

The company link can be copied. The manual leaver process stays visible; maintenance guidance moves into a tooltip. Expiry keeps the company link and explicitly distinguishes existing-member access from blocked new joins.

| Before | After |
| --- | --- |
| ![Original active connection](enterprise-sso-ui/before-settings-active.jpg) | ![Active connection with a copyable company link](enterprise-sso-ui/after-settings-active.jpg) |

<details>
<summary>Expired Enterprise access</summary>

![Existing-member access retained after Enterprise expiry](enterprise-sso-ui/after-settings-expired.jpg)

![New admission blocked until Enterprise is renewed](enterprise-sso-ui/after-join-expired.jpg)

</details>

## Recoverable settings errors — SAML-08

A failed settings request offers Retry. An expired Stirling session uses the normal login page.

| Before | After |
| --- | --- |
| ![Generic settings error incorrectly offering sign-in](enterprise-sso-ui/before-settings-error.jpg) | ![Recoverable settings error with Retry](enterprise-sso-ui/after-settings-error.jpg) |

<details>
<summary>Removing the extra sign-in step for a signed-in leader</summary>

| Before | After |
| --- | --- |
| ![The old five-minute prompt interrupted setup](enterprise-sso-ui/before-settings-reauth.jpg) | ![Test results after signing in directly with the provider](enterprise-sso-ui/after-settings-tested.jpg) |

</details>

## Managed account settings — SAML-02, SAML-05

Managed accounts show why self-deletion is unavailable. Profile controls wait for the canonical account identity and report identity-resolution failure. Optional profile guidance uses a tooltip.

| Before | After |
| --- | --- |
| ![Managed account offering account deletion](enterprise-sso-ui/before-account-settings.jpg) | ![Managed account restriction and simpler profile settings](enterprise-sso-ui/after-account-settings.jpg) |

## API keys and MCP — SAML-04, SAML-08

Company-managed accounts no longer see credential-generation controls or an MCP setup recipe that cannot complete their company sign-in. Loading and unknown team-policy states keep these controls unmounted; unmanaged accounts retain their existing experience. These are presentation guards in addition to server enforcement.

| Before | After |
| --- | --- |
| ![API key creation offered despite company policy](enterprise-sso-ui/before-api-keys.jpg) | ![Explanation that personal API keys are unavailable](enterprise-sso-ui/after-api-keys.jpg) |
| ![MCP client setup instructions without supported company login](enterprise-sso-ui/before-mcp.jpg) | ![Explicit MCP company-login limitation](enterprise-sso-ui/after-mcp.jpg) |

## Team membership — SAML-05, SAML-06

The existing Team and Users views retain the managed-membership notice and omit invitations and self-leave. The removal confirmation now says to remove identity-provider application access **first**. The review opened and cancelled the fixture confirmation; it did not remove a person.

| Team | Users |
| --- | --- |
| ![Managed team without self-leave](enterprise-sso-ui/after-team.jpg) | ![Managed Users table](enterprise-sso-ui/after-users.jpg) |

<details>
<summary>Leaver confirmation</summary>

![Remove IdP access before removing the team member](enterprise-sso-ui/after-remove-member.jpg)

</details>

## Narrow layouts

Company sign-in, account connection and setup were inspected at 355 CSS pixels of viewport width. No document-level horizontal overflow was observed. Long connection values remain in their input fields with adjacent copy controls; forms and setup cards scroll vertically.

| Company sign-in | Existing-account connection | Setup |
| --- | --- | --- |
| ![Narrow company sign-in](enterprise-sso-ui/after-mobile-company-login.jpg) | ![Narrow existing-account connection](enterprise-sso-ui/after-mobile-account-conversion.jpg) | ![Narrow setup cards](enterprise-sso-ui/after-mobile-settings.jpg) |

## Validation and limits

Validation results are recorded in the PR. Focused regression coverage includes activation of the tested revision by the same leader, copying exact connection values, retry after a service error, expired access, canonical profile identity, managed-account restrictions, credential guards, separate discovery email and the automatic return to Settings. Security and UX agents reviewed the earlier draft.

The real Keycloak/Supabase lab and its evidence are documented separately in [the SAML lab](../../testing/enterprise-sso/README.md). Screenshots use fixtures deliberately: actual Entra assignment/MFA, social/email delivery, Stripe transactions and interactive MCP-client company login are not established by this document. Desktop company login and self-service rotation of an active SAML provider remain outside the MVP.
