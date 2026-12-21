# ARTEX Business — defensive reporting workspace

A separate, local-first customer reporting workspace for the existing ARTEX repository. It imports the native Findings CSV export and helps an authorized analyst curate a remediation plan. It does **not** execute the ARTEX engine or any scans, call LLMs, invoke shell tools, capture traffic or connect to a target.

## Run locally

From the repository root, serve the directory on loopback:

```sh
python3 -m http.server 8090 --bind 127.0.0.1 --directory business
```

Open http://127.0.0.1:8090 in a browser. No accounts, API keys, dependencies or GPU are required for this workspace.

## Workflow

1. Use **Load demonstration** to explore the fictional example, or export the selected findings as **CSV** from your existing authorized ARTEX assessment.
2. Import the CSV. Enter the client organization, agreed scope, and confirm that both the assessment and report sharing are authorized.
3. Review the source finding and manually author a customer-safe title and defensive recommendation. Assign an owner and remediation status if appropriate. Explicitly approve each item for sharing.
4. Download the plain-text action plan or print / save it as a PDF using your browser. The plan is a selected remediation report, not a full security assessment, verification of findings, or certification.

Raw imported titles, summaries, task descriptions, dates, technical evidence and traffic IDs are not automatically copied into the report. False positives, duplicate and ignored rows cannot be shared. Source severity and review status are distinct. Analysts must still redact any sensitive details from manually written text. CSV input is rendered as text, not HTML; the page does not make network requests (and includes a restrictive CSP). The source code is available under the repository's AGPL-3.0 license.

All working data lives in this browser tab's memory: it is lost on refresh/close; there is no browser storage, database, hosted upload, or analytics. Downloaded reports are the user's responsibility. Load demonstration never represents actual customer data.

## Test

```sh
node --test business/model.test.mjs
```

## Commercial roadmap (not implemented)

Start with an analyst-managed service for consenting businesses, e.g. a proposed €99 basic review, €299 audit, or €149/month monitoring plan. These are illustrative prices, not validated market quotes or enabled payment plans.

A production service requires independent security review, authenticated customer and analyst accounts, server-side verified authorization records, tenant isolation, durable encrypted storage with retention and deletion policies, approved report sharing, billing and operational support. Never expose the existing autonomous testing engine directly to anonymous or self-service customers; keep it inside a separate controlled analyst environment with narrow written scope and human approvals. Review AGPL obligations before hosting modified code.

Original ARTEX documentation and license remain unchanged.
