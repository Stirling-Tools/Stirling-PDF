# Sign in to your enterprise team with company SSO

Documentation-site draft for the enterprise SaaS SAML release. Keycloak and a Supabase preview have been tested; publish after the feature is enabled and Entra assignment/MFA acceptance passes. Password-based account proof has been tested live; Google, GitHub and email-code proof still need live acceptance.

Company single sign-on lets employees use their organization's identity provider to enter the correct Stirling team. Microsoft Entra ID and other SAML 2.0 providers are supported. Your company controls who is assigned to its application; team leaders manage Stirling membership.

## Set up company SSO as a team leader

You need an active Stirling Enterprise plan or trial, permission to manage the team's members, and access to configure your company's SAML application. Start with your ordinary Stirling account. The account that owns the team does not need to be replaced.

1. Open **Settings → Company single sign-on**. Setup is available automatically while your team's Enterprise plan or trial is active.
2. Open **Setup guide** and choose **Microsoft Entra ID** or **Other SAML**. In Entra, create a non-gallery enterprise application for Stirling and choose **Single sign-on → SAML**.
3. Copy the **Identifier (Entity ID)** and **Reply URL (ACS)** from Stirling into the matching fields in **Basic SAML Configuration**. In **Attributes & Claims**, use a persistent Name ID and map the email address claim to `user.mail`. Check that your users have a work email. Set **Assignment required** to **Yes** and assign yourself under **Users and groups**.
4. Under **SAML Certificates**, download the application's **Federation Metadata XML**. This file contains Entra's issuer, sign-in URL and public signing certificate. Upload it unchanged to Stirling and select **Save SAML connection**. Files can be up to 128 KB.
5. Check for **Saved** beside **Federation Metadata XML**. Confirm that **Issuer** matches your identity provider, then select **Test connection**. In the same tab, sign in to your company provider with your own work account. Stirling connects that identity to your signed-in leader account and returns you to Settings.
6. Look for **Test passed**. Check that Stirling received your email address. If it’s missing, check the email claim with your identity provider and test again. Your team, role, billing and data stay with your existing account.
7. Assign employees in Entra and tell existing members how to connect their accounts. When you’re ready, tick the acknowledgment and select **Require company SSO**. Only the leader who passed the test can do this.
8. Copy the **Company sign-in link** and share it with employees assigned to the SAML application.

Before you require SSO, select **Replace XML** to choose a different file. Clear the selection to keep your saved settings, or select **Save SAML connection** and test again. Your team’s sign-in stays the same until you require SSO. For changes to an active connection, contact Stirling support.

Hover over or focus an info icon beside a field for help. The copy buttons copy the full Entity ID, ACS URL or company link.

## Join as a new employee

Open your company's sign-in link and select **Continue with company SSO**. Sign in using your company's identity provider, check the identity displayed, then select **Continue to my company team** and **Continue**.

Your Stirling account joins the mapped team as a Member while Enterprise access is active. Active Enterprise teams have no seat cap. Being an administrator in Entra does not make you a Stirling team leader. Ask an existing leader to grant the appropriate team role.

You can also select **Continue with company SSO** on Stirling's login page and enter your work email if your company's domain has been registered for discovery. The company link works without email discovery.

## Connect an existing team account

Choose **Connect an existing team account** on the company sign-in page. Verify the Stirling account already in this team and complete your company sign-in. You may be asked to sign in again even if another tab is already open: connecting identities needs a recent sign-in.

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

An active SSO connection remains required when your trial or paid access expires. Existing team members can still sign in, including connecting their original account for the first time. Leaders can still find the company sign-in link in settings.

New employees and removed members cannot join until Enterprise access is renewed. Saving a connection, testing a draft and activating SSO also require active Enterprise access. Renewing access restores these actions automatically; it does not change an existing connection.

## Resolve sign-in problems

| Message or situation | What to do |
| --- | --- |
| Sign in again | If your Stirling session has expired, sign in normally and return to Settings. When connecting an existing account to an active SSO team, verify that account again. |
| Start company sign-in again | Restart in the same tab. The attempt may have expired, already been used, or been replaced by a configuration change. |
| Company not found | Use the company link supplied by your team leader. Work-email discovery may not be configured. |
| Account connection required | Prove your existing Stirling account so its data and role can be preserved. |
| Wrong company or account | Use the intended company's link and the existing account that belongs to that team. If your provider keeps choosing the wrong identity, retry in a private browser window. |
| Active Enterprise plan or trial required | Ask a leader to start or renew Enterprise access. Existing members should use company sign-in or connect their original team account. |
| SAML sign-in is rejected | Ask your company administrator to check application assignment, email claims and SAML configuration. |
| Your organization is locked out | Contact Stirling support. Do not create replacement accounts to recover ownership. |

This release supports SAML company login. Custom enterprise OAuth2/OIDC, automated directory sync and group-based role assignment are not available in this release.
