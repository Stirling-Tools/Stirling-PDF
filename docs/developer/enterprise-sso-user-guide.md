# Sign in to your enterprise team with company SSO

Documentation-site draft for the enterprise SaaS SAML release. Keycloak and a Supabase preview have been tested; publish after the feature is enabled and Entra assignment/MFA acceptance passes. Password-based account proof has been tested live; Google, GitHub and email-code proof still need live acceptance.

Company single sign-on lets employees use their organization's identity provider to enter the correct Stirling team. Microsoft Entra ID and other SAML 2.0 providers are supported. Your company controls who is assigned to its application; team leaders manage Stirling membership.

## Set up company SSO as a team leader

You need an active Stirling Enterprise plan or trial, permission to manage the team's members, and access to configure your company's SAML application. Start with your ordinary Stirling account. The account that owns the team does not need to be replaced.

1. Open **Settings → Workspace → Single Sign On**. Setup is available automatically while your team's Enterprise plan or trial is active.
2. Open **Setup guide** and choose **Microsoft Entra ID** or **Other SAML**. In Entra, create a non-gallery enterprise application for Stirling and choose **Single sign-on → SAML**.
3. Copy the **Identifier (Entity ID)** and **Reply URL (ACS)** from Stirling into the matching fields in **Basic SAML Configuration**. In **Attributes & Claims**, set **NameID** to **Persistent** with a stable source such as `user.objectid`. Send the email address as a separate claim mapped to `user.mail`. For other SAML providers, also use a persistent, non-reassigned identifier. Email-shaped identifiers are blocked for new links and joins because changing an email could otherwise create a second account. Check that your users have a work email. Set **Assignment required** to **Yes** and assign yourself under **Users and groups**.
4. Under **SAML Certificates**, download the application's **Federation Metadata XML**. This file contains Entra's issuer, sign-in URL and public signing certificate. Upload it unchanged to Stirling and select **Save SAML connection**. Files can be up to 128 KB.
5. Check the **Issuer** and select **Test connection**. Sign in with your own work account. Stirling returns you to Settings without linking the account or changing how anyone signs in.
6. Check the work email beside the ticks. If you used the wrong account, sign out of the provider first and select **Test again**. If the email is missing, check the email claim in Entra before continuing.
7. Tick the box confirming which provider will manage SSO for your account. Select **Enable company SSO**. This links the tested work account to your existing Stirling account. Your role, billing and data stay with that account. You can now sign in with SSO or keep using your previous sign-in method.
8. Assign employees to the Entra application and share the **Company sign-in link** with them. SSO is optional. Employees with an existing login can still use it. Employees who joined through SSO use their work account.

The connected account count includes the leader who enabled SSO. Seeing **1 account connected** immediately after setup is expected. You can keep SSO optional for as long as you need.

### Change whether SSO is required

Leave SSO optional while your team tries it. Before requiring SSO, check that every team member can access the application in Entra and that existing members know how to connect their accounts.

1. Use the company link to sign in with SSO as a team leader. Open **Settings → Workspace → Single Sign On**.
2. Turn on **Require company SSO** and confirm. Existing password sessions and personal API keys lose access immediately.

To make SSO optional again, turn the switch off and confirm **Make SSO optional**. Members can use their previous sign-in methods and personal API keys again. The provider and linked accounts stay in place. People who only have an SSO login continue to use it.

If the switch is disabled, hover over it or focus it with Tab to see why. Testing the connection leaves you signed in with your original account. Use the **Company sign-in link** to sign in with SSO, then return to this setting.

Hover over or focus an info icon beside a field for help. The copy buttons copy the full Entity ID, ACS URL or company link.

### Change a connection

Before you enable SSO, you can repeat the test with another work account. Starting a new test clears the previous result, even if you cancel or the new test fails. Only the leader who completed the latest test can enable SSO.

Use **Replace XML** to update the signing certificate or sign-in URL for the same issuer (Entity ID) while the connection is in draft. Clear the selection to keep the saved settings. Saving a replacement requires a new test.

You can make SSO optional yourself. Contact Stirling support to remove the connection entirely or change the issuer, signing certificate or Name ID in Entra. Keep the current application available until you have a recovery plan. Employees who joined through SSO may depend on it to sign in.

An uploaded XML file is a snapshot. If Entra changes signing certificates before Stirling trusts the new one, new SSO sign-ins can fail while existing sessions keep working.

## Join as a new employee

Open your company's sign-in link and select **Continue with company SSO**. Sign in with your company's identity provider. Stirling opens the app automatically.

Your Stirling account joins the mapped team as a Member while Enterprise access is active. Active Enterprise teams have no seat cap. Being an administrator in Entra does not make you a Stirling team leader. Ask an existing leader to grant the appropriate team role.

You can also select **Continue with company SSO** on Stirling's login page and enter your work email if your company's domain has been registered for discovery. The company link works without email discovery.

## Link an existing Stirling account

If your work and Stirling emails differ, open the company link and choose **Link an existing Stirling account** before work sign-in. A matching email prompts verification after work sign-in. Verify your Stirling account, complete company sign-in if prompted, then select **Connect my existing account**. Stirling may ask you to verify the account even if you have another tab open.

Select **Cancel linking** to discard this attempt and return to company sign-in.

For email-code verification, enter your existing account email, expand **Use an email verification code**, and select **Email me a verification code**. Keep this tab open, enter the code and select **Verify code**.

Your existing account and team role are preserved. Matching email addresses do not automatically combine accounts. If your existing account uses a different email, choose the connection option explicitly and prove access to both identities.

An account in a separate personal team or another company team cannot be moved into this enterprise team through this screen. Contact your team leader or Stirling support to resolve membership before connecting it. If you cannot access your existing account, recover that account first.

## Manage members and leavers

Employees assigned to the company SAML application join when they first complete company sign-in, provided Enterprise access is active. Email invitations are unavailable once company SSO is required.

To remove an employee:

1. Remove their access to the company's identity-provider application.
2. Open **Users** in Stirling and remove them from the team.

Removal blocks their existing company sessions when Stirling next checks access. Previously opened profile images may remain accessible from caches, and downloaded copies cannot be recalled. This release has no directory sync: removing someone only in Entra does not automatically remove their Stirling membership or immediately end an existing Stirling session. If they remain eligible for a new company login, they can rejoin as a Member while Enterprise access is active.

A sign-in already authenticated by the identity provider can still finish after team removal. Remove identity-provider access first to prevent further sign-ins; this release does not cancel pending sign-ins or keep a separate blocked-user list.

Members cannot leave a company-managed team themselves or use an invitation to switch away. They can sign out normally and ask a leader to remove them. Ordinary login and personal API keys cannot access a team that requires company SSO.

## When Enterprise access ends

Your current sign-in policy stays in place. Existing members can sign in, including connecting their original account for the first time. Leaders can still find the company sign-in link in Settings.

New employees and removed members cannot join until Enterprise access is renewed. Saving, testing, enabling and requiring SSO also need active Enterprise access.

## Resolve sign-in problems

| Message or situation | What to do |
| --- | --- |
| Sign in again | If your Stirling session has expired, sign in normally and return to Settings. When connecting an existing account to an active SSO team, verify that account again. |
| Sign-in keeps returning to company SSO | Select **Sign out and switch accounts** to end this browser session, then sign in with the account you want to use. If your team requires SSO, keep using company sign-in for that team. |
| Start company sign-in again | Select **Continue with company SSO** in the same tab. The attempt may have expired, already been used, or been replaced by a configuration change. |
| Company not found | Use the company link supplied by your team leader. Work-email discovery may not be configured. |
| Account connection required | Prove your existing Stirling account so its data and role can be preserved. |
| Wrong company or account | Use the intended company's link and the existing account that belongs to that team. If your provider keeps choosing the wrong identity, retry in a private browser window. |
| Active Enterprise plan or trial required | Ask a leader to start or renew Enterprise access. Existing members should use company sign-in or connect their original team account. |
| Email changed | Keep the same persistent NameID. The old email may still appear in Stirling. Contact support before changing an active NameID mapping. |
| SAML sign-in is rejected | Ask your company administrator to check application assignment, email claims and SAML configuration. |
| Your organization is locked out | Contact Stirling support. Do not create replacement accounts to recover ownership. |

This release supports SAML company login. Custom enterprise OAuth2/OIDC, automated directory sync and group-based role assignment are not available in this release.
