# Enterprise SSO UI review

Visual review for [PR #8401](https://github.com/Stirling-Tools/Stirling-PDF/pull/8401), updated 18 December 2026. The implementation follows [SAML-01–09](ENTERPRISE_SSO.md#acceptance-requirements) and the [customer guide](https://github.com/Stirling-Tools/Stirling-Tools.github.io/blob/436fd9a7fbf43bcb72a267b80a150b40df822dbd/docs/Cloud/Company-SSO.md).

The setup flow separates testing, linking the leader and requiring company sign-in. Stirling tooltips explain each decision. Errors and membership restrictions stay visible.

## Screenshot provenance

The Workspace, API keys, MCP and editor screenshots show the running SaaS app with lab accounts. The confirmation for requiring SSO uses a simulated optional policy. The editor opened after a real Keycloak sign-in through the Supabase preview. The other screenshots use the actual React components in an isolated review host with synthetic data. The screenshots contain no customer records, credentials or SAML assertions.

- Most original screenshots use `62b7f772c90`. The main login comparison uses `78d65cd9f99`, the five-minute prompt uses `4fcdc5c97c8` and the empty picker after saving uses `e7e280ec7cf`.
- Updated screenshots use the components included with this document. The Workspace view is 1,280 CSS pixels wide. Other desktop views are approximately 1,091 pixels wide and narrow views are 355 pixels wide. Click an image to inspect it at full size.

## Sign-in from the application — SAML-03, SAML-08

The company option now shares the width, height, spacing and icon treatment of the other sign-in methods.

| Before | After |
| --- | --- |
| ![Small, isolated company SSO button](enterprise-sso-ui/before-login.jpg) | ![Company SSO aligned with the other sign-in options](enterprise-sso-ui/after-login.jpg) |

## Company sign-in — SAML-03, SAML-04, SAML-08

The first screen asks for a work email unless a company link already identifies the provider. Signed-out visitors can go back to ordinary sign-in. An expired attempt returns to the same primary action.

| Before | After |
| --- | --- |
| ![Original company sign-in form](enterprise-sso-ui/before-company-login.jpg) | ![Company sign-in in the shared authentication shell](enterprise-sso-ui/after-company-login.jpg) |

If Stirling still has a session that the team cannot accept, **Sign out and switch accounts** ends that browser session and returns to login. Opening this page alone leaves the session intact.

![Switching accounts from company sign-in](enterprise-sso-ui/after-company-switch-account.jpg)

## Existing-account connection — SAML-02

The company link offers one sign-in action. Members verify an existing account only after company authentication finds a matching email. Password, social sign-in and email-code options verify the original account. **Cancel linking** discards the attempt and both temporary sign-ins.

![Company link before authentication](enterprise-sso-ui/after-company-link.jpg)

| Before | After |
| --- | --- |
| ![Original account conversion with verification below company sign-in](enterprise-sso-ui/before-account-conversion.jpg) | ![Existing-account verification after company authentication](enterprise-sso-ui/after-account-conversion.jpg) |

## Entering the team — SAML-02, SAML-03, SAML-05

A successful company sign-in opens the editor directly. The app installs the session only after the server admits the member. Existing account linking still requires explicit confirmation.

| Before | After |
| --- | --- |
| ![Company admission confirmation](enterprise-sso-ui/after-company-confirm.jpg) | ![Editor immediately after company authentication](enterprise-sso-ui/after-company-editor.jpg) |

<details>
<summary>Earlier confirmation screens removed from this flow</summary>

![Original membership confirmation](enterprise-sso-ui/before-company-confirm.jpg)
![Former success step](enterprise-sso-ui/after-company-success.jpg)

</details>

## Self-service setup — SAML-01, SAML-08

Team leaders open **Settings → Workspace → Single Sign On**. The page has one title. Setup actions align to the right on desktop and wrap on narrow screens. Existing links and SAML callbacks still use `/settings/identity`.

![Single Sign On under Workspace with the issuer and right-aligned controls](enterprise-sso-ui/after-settings-workspace.jpg)

The four-page guide ends with the company link and optional work email sign-in. The owner can copy the live service provider values, move between steps and switch providers without changing the draft. The guide screenshots use a simulated draft in the test workspace. Each field has a Stirling tooltip. After saving, the provider’s issuer and **Replace XML** appear in place of the empty picker. The issuer comes from the provider registered in Supabase and survives a refresh.

| Previous draft | Saved draft |
| --- | --- |
| ![The empty file picker after a successful save](enterprise-sso-ui/before-settings-start.jpg) | ![Saved issuer and Replace XML button](enterprise-sso-ui/after-settings-start.jpg) |

**Test connection** returns the verified work email without linking it. Sign out of the identity provider first to check another account with **Test again**. Confirming the provider unlocks **Enable company SSO**. Selecting a replacement file disables confirmation until the file is cleared or saved and tested.

| Before | After |
| --- | --- |
| ![Original tested SAML configuration](enterprise-sso-ui/before-settings-tested.jpg) | ![Three setup steps with optional guidance in tooltips](enterprise-sso-ui/after-settings-tested.jpg) |

<details>
<summary>Dark mode and leader test results</summary>

| Saved metadata | Replacement awaiting save |
| --- | --- |
| ![Saved issuer in dark mode](enterprise-sso-ui/after-settings-saved-dark.jpg) | ![Pending file with testing disabled until saved or cleared](enterprise-sso-ui/after-settings-replacing-dark.jpg) |

| Team sign-in after testing | Keyboard help for team sign-in |
| --- | --- |
| ![Completed checks and provider confirmation in dark mode](enterprise-sso-ui/after-settings-tested-dark.jpg) | ![Tooltip explaining the next sign-in](enterprise-sso-ui/after-settings-activation-tip.jpg) |

</details>

### Four-page setup guides

Both paths finish with the same instructions. The owner can share the link immediately after activation and send the link and each exact email domain to their Stirling contact for work email sign-in.

| Microsoft Entra ID | Other SAML providers |
| --- | --- |
| ![Entra application and copyable values](enterprise-sso-ui/after-settings-guide.jpg) | ![SAML application with entity ID and ACS](enterprise-sso-ui/other-1.jpg) |
| ![Entra persistent NameID and work email](enterprise-sso-ui/entra-2.jpg) | ![SAML signing and NameID](enterprise-sso-ui/other-2.jpg) |
| ![Entra assignments and metadata export](enterprise-sso-ui/entra-3.jpg) | ![SAML assignments and metadata export](enterprise-sso-ui/other-3.jpg) |
| ![Entra sign-in link and domain request](enterprise-sso-ui/entra-4.jpg) | ![Other SAML sign-in link and domain request](enterprise-sso-ui/other-4.jpg) |

[First page at 355 pixels](enterprise-sso-ui/mobile-1.jpg) · [Last page at 355 pixels](enterprise-sso-ui/mobile-4.jpg)

### Work email sign-in — SAML-03

The workspace shows how to request a domain until one is connected. The same row then lists the domains Stirling added. These examples use simulated settings in the running app.

| Before adding domains | After adding domains |
| --- | --- |
| ![Company link and instructions for the owner](enterprise-sso-ui/before-domain.jpg) | ![Main domain and UK subdomain listed](enterprise-sso-ui/after-domain.jpg) |

[View the tooltip for configured domains](enterprise-sso-ui/after-domain-help.jpg) · [View the narrow layout](enterprise-sso-ui/after-mobile-active.jpg)

<details>
<summary>Keyboard help and missing email claim</summary>

![Testing leaves the account unlinked](enterprise-sso-ui/after-settings-link-tip.jpg)

![Metadata requirements in the Stirling tooltip on keyboard focus](enterprise-sso-ui/after-settings-tooltip.jpg)

![A missing email claim is flagged beside the test results](enterprise-sso-ui/after-settings-result.jpg)

</details>

## Active connection and expired access — SAML-04, SAML-05, SAML-06, SAML-07

The card shows the connected account count, company link, work email status and one **Require company SSO** switch. The info icon explains what requiring SSO does. Hover over the disabled switch or focus it with Tab to see why it is unavailable. Instructions for removing access appear when removing a member.

| Policy explanation | Disabled switch after setup |
| --- | --- |
| ![The info icon explains how requiring SSO affects sign-in and API keys](enterprise-sso-ui/after-policy-help.jpg) | ![The switch explains how to sign in with SSO to change the policy](enterprise-sso-ui/after-policy-disabled.jpg) |

| Before | After enabling SSO |
| --- | --- |
| ![Removal instructions shown after setup](enterprise-sso-ui/before-settings-optional-owner.jpg) | ![Optional SSO with one connected account and a copyable sign-in link](enterprise-sso-ui/after-settings-optional-owner.jpg) |

Only a leader using live company SSO can change enforcement. The original settings tab refreshes when the sign-in identity changes or the tab regains focus. Both changes need confirmation. The switch stays in its saved position until the server accepts the change.

| Narrow screen after setup | Leader using company SSO |
| --- | --- |
| ![Company sign-in at 355 pixels wide](enterprise-sso-ui/after-mobile-active.jpg) | ![A leader can change the policy](enterprise-sso-ui/after-settings-optional.jpg) |

| Require SSO | Make SSO optional |
| --- | --- |
| ![Confirm blocking other sign-in methods](enterprise-sso-ui/after-confirm-required.jpg) | ![Confirm restoring previous sign-in methods](enterprise-sso-ui/after-confirm-optional.jpg) |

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

The SSO switch controls web sign-in. Owners and members keep the usual API key controls and MCP connection guide. These screenshots show the Keycloak test workspace with a sample key and a simulated list of keys.

| Before | After |
| --- | --- |
| ![API key creation before SSO](enterprise-sso-ui/before-api-keys.jpg) | ![The owner can still create and manage API keys with required SSO](enterprise-sso-ui/after-api-keys.jpg) |
| ![MCP setup before SSO](enterprise-sso-ui/before-mcp.jpg) | ![MCP client setup stays available with required SSO](enterprise-sso-ui/after-mcp.jpg) |

## Team membership — SAML-05, SAML-06, SAML-09

Users shows the seats in use on unlimited plans and hides **Add seats**. A new team with just its owner shows **1 seat · Unlimited**.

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

Validation results are recorded in the PR. Focused regression coverage includes activation of the tested revision by the same leader, copying exact connection values, retry after a service error, expired access, canonical profile identity, managed-account restrictions, API key and MCP access, separate discovery email and the automatic return to Settings. Security and UX agents reviewed the earlier draft.

The real Keycloak/Supabase lab and its evidence are documented separately in [the SAML lab](../../testing/enterprise-sso/README.md). Screenshots use fixtures deliberately: actual Entra assignment/MFA, social/email delivery, Stripe transactions and interactive MCP-client company login are not established by this document. Desktop company login and self-service rotation of an active SAML provider remain outside the MVP.
