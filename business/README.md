# ARTEX Business — defensive reporting and client portal

A separate, local-first workspace for preparing analyst-reviewed defensive remediation plans from the existing ARTEX Findings CSV export, plus a loopback-only customer portal pilot. It does **not** execute the ARTEX engine or any scans, call LLMs, invoke shell tools, capture traffic, connect to targets, or collect payments.

## Start the customer portal pilot

Python 3.10+ with its standard library is sufficient. From the repository root:

```sh
python3 business/server.py --create-analyst analyst@example.test
python3 business/server.py
```

Choose a unique analyst password at the interactive prompt (12+ characters). Open http://127.0.0.1:8090. Create a customer account using the registration tab. The administrator-created analyst account uses the same sign-in page. The SQLite database is created in `~/.local/share/artex-business/portal.sqlite3` by default; use the same `--db` path with both commands to select another private file.

The pilot is deliberately bound to loopback, rejects requests to unexpected Host values and rejects cross-origin writes. It is unsuitable for direct internet exposure. No API keys, paid services, GPU, external dependencies or real data are required for evaluation.

## Authorized engagement workflow

1. The customer registers, picks one service enquiry, enters its requested scope and attests that they have the authority to request it. Pricing is indicative only.
2. The analyst independently verifies the customer's written authorization, including agreed scope and report sharing permission. Only then record an authorization reference and approve the request. This is a manual authorization workflow, **not automated proof of domain ownership**. Approval does not launch any test.
3. The analyst opens **Analyst workspace** from the portal and imports a CSV of findings from an independently authorized ARTEX assessment. (Use fictional data for local evaluation; the workspace's built-in demonstration cannot be published.)
4. Enter the exact organization and scope from the approved enquiry. Review each finding, manually author a customer-safe title and defensive recommendation, and approve each selected item for sharing. Export the reviewed JSON package from the workspace.
5. Return to the analyst portal, choose **Publish report**, select the JSON package and review every entry. Confirm manual redaction. The server accepts only a limited action-plan schema with the exact approved scope and client. The customer can then view/download it from their own account. No raw CSV/evidence upload endpoint exists.
6. The customer can withdraw an active enquiry prior to report delivery.

## Run just the offline workspace

```sh
python3 -m http.server 8090 --bind 127.0.0.1 --directory business
```

Open http://127.0.0.1:8090/index.html. Use **Load demonstration** to explore fictional data or import the native Findings CSV export. Download a plain-text action plan, print/save a PDF from the browser, or export a reviewed JSON package for the pilot. Raw imported titles, summaries, task descriptions, dates, technical evidence and traffic IDs are not automatically copied into the package or report; false-positive, duplicate and ignored rows cannot be shared. An authorized analyst must still manually redact every customer-facing field. Offline working data lives only in the tab's memory.

## Data and security boundaries

* Client portal: customer accounts are separate from analyst accounts. Each customer sees only their own requests and published plans. Authorized analysts see all requests in this single-operator pilot.
* Passwords use salted PBKDF2-HMAC-SHA256; sessions expire, use hashed tokens in SQLite and HttpOnly/SameSite cookies. Host and origin checks, custom-header write protection, basic login throttling, and input length/schema checks are included.
* The database stores account emails, organization names, scopes, authorization references and curated reports. It is private to the host user; it is **not encrypted at rest by this application**. Only use synthetic information in pilot testing. Do not include credentials, raw HTTP messages or confidential contracts in any form. Keep the database outside a web root, back it up securely, and set a retention/deletion policy before using customer data.
* The customer portal is not a security certificate or automated finding verification. No scan runner or offensive tools are connected to it. The original ARTEX code and safeguards remain unchanged.
* Source is available under the repository's AGPL-3.0 license.

## Test

```sh
node --test business/model.test.mjs
python3 -m unittest discover -s business -p 'server_test.py' -v
```

The Python suite exercises an actual loopback HTTP server, SQLite persistence, registration, sign-in, role and tenant separation, approval prerequisites, report schema/scope validation, publication, logout and cross-origin/write protection.

## Commercial roadmap (not implemented)

The illustrative €99 basic review, €299 audit and €149/month monitoring enquiry are not enabled payment or subscription plans. Before any public pilot: independently review security and privacy, use a production server and TLS, add secure cookies, email verification, password recovery, MFA, tenant-level analyst permissions, an audit history, durable encrypted storage, backups, retention, deletion and customer support. Verify the consent process and ensure the offering follows the license. Add payment processing only after pricing and commercial/legal review. Do not expose the existing autonomous testing engine to anonymous or self-service customers; keep it in a separate controlled analyst environment.

## Vercel public preview

Vercel hosts the fictional-data frontend **only**; the Python/SQLite pilot is not a serverless production backend. The build copies only the four browser assets into `dist/` and disables actual CSV imports and review package export. No customer information, local database, credentials, scanner or API is deployed.

1. Import the GitHub repository into Vercel, using the business preview branch rather than the unchanged upstream `main`.
2. Set Root Directory to `business`, Framework Preset to Other, and allow `business/vercel.json` to set the build command (`node build-vercel.mjs`) and Output Directory (`dist`).
3. Deploy the preview. Use fictional example data only. Customer registrations, actual reports and the business portal remain local-only until a managed database, production authentication and a full security review are implemented.

Validate the bundle locally:

```sh
cd business
node build-vercel.mjs
node --check dist/app.mjs
python3 -m http.server 8090 --bind 127.0.0.1 --directory dist
```

The static preview is not a public subscription service or a production deployment of the pilot.
