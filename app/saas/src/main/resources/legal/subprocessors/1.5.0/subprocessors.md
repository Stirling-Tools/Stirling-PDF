# Stirling PDF Subprocessors

**Version 1.5.0** · December 24, 2026

This page has two lists. Section A names the providers that process customer data for us when we provide the Services. It is Annex III of our [Data Processing Addendum](https://www.stirling.com/legal/dpa). Section B names providers we use to run our own business. They are not part of Annex III.

AI providers receive prompts and the document text or excerpts a feature needs, not the PDF itself. For a short document, that can be all of its text. When Classification cannot place a file on the device, the PDF is sent to our own servers, and its name and the text of up to four pages go to Anthropic.

## A. Providers that process customer data

| Provider | What it does | Data | Applies to | Location |
| --- | --- | --- | --- | --- |
| Amazon Web Services | Runs the servers that process files on Stirling Cloud | Files while they are processed, account and usage data | Stirling Cloud | United States |
| Supabase | Database, sign-in and file storage | Account, workspace and configuration data, and files saved to Stirling Cloud (encrypted at rest) | Anyone with a Stirling account, and self-hosted servers linked to one | United Kingdom |
| Anthropic, PBC | AI models (Claude), for product features and for drafting replies to support requests | Prompts and the document text or excerpts a feature needs. For Classification, the file name and the text of up to four pages. For support requests, names, email addresses and message text, without attachments | AI features on Stirling Cloud, including Classification, which is on by default; self-hosted servers that use Stirling Cloud AI; and support requests | US company |
| Voyage AI | Embedding models for search and retrieval | Text excerpts | Retrieval features on Stirling Cloud, and self-hosted servers that use Stirling Cloud AI | US company |
| Postmark (AC PM, LLC) | Account emails: sign-up, password reset, invitations, welcome, trial reminders and account deletion | Names, email addresses, message content | Anyone with a Stirling account | United States |
| Userback Pty Ltd | In-app feedback | User ID, name and email address when a signed-in user opens the app, and any feedback they send, which can include a screenshot | Stirling Cloud | United States. The company is in Australia |
| Cloudflare, Inc. | Delivers the Stirling Cloud web app and measures page performance. Hosts a support tool | IP address, device and page data. In the support tool, email addresses, names and message text, without attachments | Stirling Cloud, and support requests handled in that tool | US company |
| Slack Technologies, LLC | Where our team handles support requests | Names, email addresses, message text and attachments | Support requests sent to us by email or web form | US company |
| Google LLC | Our support mailbox | Names, email addresses, message text and attachments | Support requests sent to us by email | US company |
| kapa.ai, Inc. | Searches our documentation to help us answer support requests | Questions written from support messages | Support requests | US company |
| PostHog | Product usage statistics | Pseudonymous usage events and diagnostic data, never file content | Stirling Cloud, and self-hosted servers where analytics are turned on | European Union |
| Scarf | Product usage statistics | The path of each page opened, with the IP address and browser details that come with the request, never file content. Only after the user accepts analytics | Stirling Cloud, and self-hosted servers where analytics are turned on | US company |

## B. Providers for our own business

| Provider | What it does | Data | Location |
| --- | --- | --- | --- |
| Stripe | Payments, as an independent controller. Card details go directly to Stripe | Billing contact and payment details | US company |
| Keygen LLC | License keys for paid self-hosted customers | Email address of the license owner, and license details | United States |
| Slack Technologies, LLC | Billing and sales notices to our team | Names, email addresses, subscription details | US company |
| kapa.ai, Inc. | The Ask AI assistant on our website and documentation. It uses Google reCAPTCHA to prevent abuse | Questions and answers. reCAPTCHA sets a Google cookie | US company |
| Google LLC (Google Analytics) | Website measurement | Cookie identifiers, pages viewed, IP address | US company |
| PostHog | Website measurement | Pseudonymous usage events | European Union |
| Ploy | Website hosting and measurement | Usage and device data, and business information matched to visits with its data providers | US company |

Data can also be accessed from places other than the location shown. Providers and their staff may access it from other countries under the transfer terms in our Data Processing Addendum.

## What changed in version 1.5.0

This version corrects our list. Postmark, Userback, Cloudflare, Slack, Keygen, Kapa and Scarf were already in use and were missing from recent versions. We also corrected what we use Google for. Recent versions described it as sending service email. Postmark sends account email, and Google runs our support mailbox. Files saved to Stirling Cloud are stored with Supabase, not Amazon Web Services as we said before. We added that Anthropic and Kapa help us answer support requests. Providers we use only for our own business now have their own section.
