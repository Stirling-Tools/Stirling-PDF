# Stirling EULA & Commercial Terms

**Version 1.1.0** · Effective: December 24, 2026

## 1. Agreement; acceptance; precedence

These EULA & Commercial Terms (“EULA”) supplement the [Stirling Terms of Service](https://www.stirling.com/terms-conditions). If they conflict, this EULA controls for the software and the commercial terms below. Open-source components are governed by their own licenses, which control for those components. The disclaimers, liability limits, governing law and dispute terms in the Terms of Service apply to this EULA.

You accept this EULA by an affirmative act presented in the product: clicking a clearly labeled acceptance control at account creation, workspace creation, or purchase. If you accept on behalf of an organization, you represent that you have authority to bind it, and “you” means that organization. Paid plans are offered for business and professional use, purchased by or on behalf of an organization or professional practice by an authorized purchaser; the free Editor is available to everyone. We keep a record of the version you accepted, when, and the acceptance shown to you.

## 2. The products

**The Stirling PDF Editor** is free to use by hand, whether in the browser, as a desktop application, or self-hosted. The Free plan covers one (1) user on Stirling Cloud and up to five (5) users on your own server. Usage limits on automated processing, fair-use rules (Section 11), support levels, and the feature set may change over time, and third-party costs (such as your own hosting) are yours. The Editor’s open-source components remain available under their own licenses independently of this EULA.

**The Stirling Team plan** licenses team use of the software: one dollar ($1) per provisioned user per month, or ten dollars ($10) per provisioned user per year, for up to five hundred (500) provisioned users. Fees are counted on the provisioned user roster, regardless of activity. Billing cadence (monthly or annual) is chosen at purchase. Users added during a billing period are prorated to the remainder of the period; users removed come off at the next renewal. More than five hundred (500) users requires an Enterprise agreement. The [plans page](https://www.stirling.com/pricing) lists the features of each plan. Team-plan billing mechanics are in Section 6.

**Enterprise** is sold under a signed agreement and quote. SAML single sign-on, SCIM provisioning and audit logging are Enterprise features. Some features need a self-hosted server; the documentation says which.

**The Stirling PDF Processor** is the paid capability that processes PDFs automatically (automations, pipelines, processing folders, AI features, the API and MCP) once your monthly credits are used. It is billed on the meter below, with no standing fee. An active Team plan is not required.

## 3. Definitions

**“Credit”**: the unit that automated processing uses. On Stirling Cloud, and on servers linked to it, one credit covers one file of up to 50 megabytes, whatever its number of pages. A larger file uses one credit for every 50 megabytes or part of that. On a server that is not linked, one credit covers up to 25 pages and 5 megabytes, and a larger file uses one credit for every 25 pages or every 5 megabytes, whichever gives more. An operation that takes several files counts each input file. A pipeline of up to ten (10) steps counts once; the count starts again after every ten steps. **“File”**: a document submitted for processing. Tools you run yourself in the editor and reader do not use credits.

## 4. Metered billing (pay as you go)

4.1 **Rate; what meters.** After your monthly allowance, each credit costs one cent ($0.01). Automations, pipelines, processing folders, AI features, API calls and MCP actions use credits. **Calls and steps that fail do not use credits.** Processing the same file again counts again. Rate changes follow the notice terms in Section 12 and apply prospectively. **Example:** on Stirling Cloud, a 60-page, 2-megabyte file uses one credit.

4.2 **Monthly allowance.** Each team receives free credits every calendar month: 1,000 on the Free plan and 2,500 on the Team plan. Servers linked to the team share them. A self-hosted server that is not linked has its own 1,000 credits a month. Unused credits do not carry over. When the allowance is used up, automated processing pauses until the next month or until the Processor is switched on; tools you run by hand keep working. Promotions, if offered, carry their own published terms. We may change the allowance under the notice terms of Section 12.

4.3 **Invoices.** Usage is invoiced monthly on the 1st for the prior cycle, charged to your payment method on file (card or ACH debit). You authorize these charges at the time you switch on the Processor.

4.4 **Usage records.** Our usage records are the starting point for billing, subject to Section 4.5. Your Usage & Billing page shows consumption.

4.5 **Billing disputes.** You may dispute a charge or metering record in good faith within sixty (60) days of the invoice or charge date. We will investigate, provide the relevant usage detail, and correct confirmed errors by credit or refund. You can show that a record is wrong. Undisputed amounts remain payable.

## 5. Spend limits

5.1 You set a monthly spend limit when you switch on the Processor. Automated processing pauses when usage reaches the limit and can continue when you raise it or the next month starts. Nothing already processed is lost. You can change the limit at any time in Usage & Billing.

## 6. Team plan billing; cancellation; downgrade

6.1 **Renewal.** Team subscriptions renew automatically for successive periods matching your billing cadence, at the then-current price subject to Section 12’s fee-change notice. The renewal terms are shown next to the pay button at purchase.

6.2 **Cancellation; downgrade; reductions.** The team owner can cancel online at any time from Usage & Billing, with no notice period. Cancellation and downgrades take effect at the end of the current billing term. Reductions in provisioned users take effect at renewal; amounts paid for the current term are not refunded except where required by law. Accrued metered usage remains payable. We keep your data as the Terms of Service and [Privacy Policy](https://www.stirling.com/privacy-policy) describe.

6.3 **Failed payments; taxes.** If a renewal or usage charge fails, we may retry and will notify you; we may suspend paid features after notice and a reasonable opportunity to update your payment method. Prices exclude taxes; you are responsible for applicable taxes other than our income taxes.

## 7. Prepaid capacity (self-serve annual)

7.1 **Offer.** You may prepay twelve (12) months of processing capacity for the price of ten (10), sized at purchase. Payment by card, or by bank transfer against a generated invoice (net 30); prepaid capacity activates when payment clears.

7.2 **No automatic renewal.** Prepaid capacity does not renew. It lasts twelve (12) months from activation.

7.3 **When it runs out.** You agree at purchase that when your prepaid capacity is used up or expires, automated processing continues at the metered rate in Section 4, up to your monthly spend limit, unless you cancel. You can cancel at any time in Usage & Billing. Without an active metered plan, automated processing pauses, and the tools you run by hand keep working.

7.4 **Use; expiry.** Prepaid credits are used before metered billing starts. Unused prepaid credits expire at the end of the twelve months and are not refunded, except where the law requires it.

7.5 **Cap.** Self-serve prepaid capacity is limited to 1,000,000 credits per year; larger volumes are available under an Enterprise agreement.

## 8. AI features

8.1 **On Stirling Cloud.** AI is part of Stirling Cloud and is on by default. AI features use models from the providers in our [subprocessor list](https://www.stirling.com/legal/subprocessors): Anthropic (Claude) and Voyage AI. They receive prompts and the document text or excerpts the feature needs, not the PDF itself. For a short document, that can be all of its text.

**Classification** sorts your PDFs by type, and every Stirling Cloud team starts with it on. A built-in check on your device runs first. If it is not sure what a file is, the file is sent to our servers, and its name and the text of up to four pages (the first two and the last two) go to an AI provider. A team administrator can pause Classification at any time in Processor, under Pipelines. In the desktop app, an administrator can require all processing to stay on the device, which also turns off AI and Classification.

8.2 **On your own server.** Your administrator chooses the AI provider and supplies the keys, or runs local models, or connects to Stirling Cloud AI. Content goes to the provider your administrator chose. AI is off until it is set up.

8.3 **Your content and our models.** Neither we nor Anthropic or Voyage AI use your content to train models.

8.4 **Using AI outputs.** AI outputs can be wrong; review them before relying on them. You may not use them as the sole basis for decisions with legal or similarly significant effects on a person, including employment, credit, housing, education, health care, or legal status, without meaningful human review. AI features use credits.

## 9. Evaluations and trials

Enterprise trials run fourteen (14) days, require no payment method, and are provided for evaluation only, AS IS, without service level commitments. Either party may end an evaluation at any time; on expiry your workspace continues on the free Editor plan.

## 10. Self-hosted and desktop software

10.1 **License.** We grant you a non-exclusive, non-transferable license to install and run the desktop application and the self-hosted software under your plan, for your business, professional, and personal purposes, including processing documents that belong to your own clients as part of professional services you provide, so long as workspace access remains limited to your Authorized Users. Open-source components remain under their own licenses.

10.2 **What self-hosted servers send us.** A server linked to your Stirling account sends its name, address and instance ID, user count and credits used, and receives your plan and remaining credits. A server with a license key checks the key online. We do not receive PDFs, file names, file sizes, file hashes or user lists through either. If your administrator turns on analytics, the server also sends usage statistics, never document contents. A server activated with an offline certificate file does not need a connection to Stirling. If your server uses Stirling Cloud AI, Section 8.1 applies to that content. You will not disable, circumvent, or falsify license validation or metering.

10.3 **Updates.** Security patches and upgrades are made available for supported versions; some updates may install automatically per Terms of Service §5.

10.4 **Authorized users and administration.** “Authorized Users” are your employees, and the employees of your affiliates and contractors working on your behalf, whom you provision through your workspace. The Team plan licenses up to five hundred (500) provisioned users, each billed under Section 2. Cloud and self-hosted deployments enforce licensed capacity at provisioning. Users already provisioned are never cut off, and exceeding licensed capacity under a legacy agreement is a license-compliance matter to remedy by moving to the current Team plan or an Enterprise agreement. You are responsible for your users’ credentials, your administrators’ actions, and your users’ compliance with this EULA. One workspace serves one legal entity and its affiliates; serving unrelated third parties requires a separate agreement. You may not redistribute the Processor or offer it as a hosted service to others. On termination or downgrade, self-hosted Processor licenses expire per the license mechanism; installed Editor copies remain usable under the free plan. We may verify license compliance through the validation mechanism in Section 10.2.

## 11. Fair use

Free-tier and flat-price features are subject to fair use: we may throttle or decline usage patterns that abuse free processing (for example, automation disguised as manual editing) after notice where practicable.

## 12. Changes to this EULA; fee changes

We may update this EULA. Material changes take effect thirty (30) days after notice. Fee increases and changes that materially reduce your rights take effect at your next billing cycle, and not before prepaid capacity you already bought has ended, and we will notify you before they apply. Changes to dispute-resolution terms, automatic-renewal terms, pricing, or other material adverse changes require your renewed affirmative acceptance where the law of your jurisdiction requires it; continued use alone is not acceptance of those changes. Changes strictly necessary for legal compliance or security may take effect sooner with notice. Earlier versions are available on request. Nothing in this EULA limits rights that applicable law does not permit to be limited or waived; where such law grants you a non-waivable right, that right prevails.

## 13. Personal data

Where we process personal data on your behalf, our [Data Processing Addendum](https://www.stirling.com/legal/dpa) applies and forms part of this EULA.

## 14. Enterprise and optional terms

This EULA does not apply to an order made under a signed Stirling Enterprise agreement, including where a user accepts it in the product. We do not provide an indemnity for third-party intellectual property claims under this EULA. An IP indemnity is available to Enterprise customers as a separately priced option.
