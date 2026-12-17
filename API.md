# Service and API reference

Use [DEPLOY.md](DEPLOY.md) for the in-place update and smoke tests.

## Scope and architecture

RateDesk runs one Flask app for the UI and API. Its original client uses same-origin requests. The hosted entry point is `wsgi:app`. The Windows launcher uses Waitress on loopback. Gunicorn starts one process with four request threads. The original request token, jobs, cancellations and Gemini pacing lock belong to that process. Extra Gunicorn workers, automatic process recycling or multiple service replicas can lose the current workspace. The server permits two hosted workspaces, a single active pricing worker and one large import or export operation at a time. A queued job can wait while an earlier job is paused for quota. Use Stop or Clear to release it.

The original catalog, PWD source list, workbook engine, regional pricing arithmetic, Gemini URL validation and original tests are included. Rate and approval storage now supports either SQLite or PostgreSQL. An initialized PostgreSQL database uses the `ratedesk` schema and loads candidate rates in batches of up to 400 item groups. Connections close before Gemini calls and quota waits. The SQL lookup returns candidates to the same compatibility checks as the local library. New rates are stored in hundredths of a taka and public responses keep the region order Dhaka, Chattogram, Rajshahi, Khulna.

The hosted interface is meant for a trusted operator or small trusted team. All operators share one password and library. Public endpoints are internet-reachable. Only the health check allows anonymous access. There is no cross-origin browser access policy for an unrelated frontend. Use the included same-origin UI or an authenticated server client. An API client must keep credentials private.

## Request sequence

1. Call `GET /api/health` without credentials to check the worker. This does not consume Gemini or database quota.
2. On Render send HTTP Basic authentication with user `ratedesk` and your generated password on every other request. Use HTTPS. Load `GET /` and read the content of `<meta name="ratedesk">`. The local loopback launcher skips HTTP Basic.
3. Send this token as `X-RateDesk` with a fresh 32-character lowercase hexadecimal `X-Workspace` ID on every subsequent API request. Reuse that ID for the entire estimate. The existing web client manages both headers. After a restart reload the page for a new token. Saved projects remain in the configured database. Legacy uploaded jobs need a fresh upload. Do not disclose or log these headers.
4. For uploads, send workbook bytes directly as `application/octet-stream`. For JSON operations, set `Content-Type: application/json`. For an executable example see [smoke_test.py](smoke_test.py).

## Shared projects

All routes use the same authentication and headers as the library. Project IDs are opaque. Every write after creation needs the integer version returned by the latest read or save. Each successful edit returns an updated project summary. Handle 409 by reviewing a fresh copy before reapplying a change.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/projects` | Recent projects, 20 per page. Optional q and cursor. URL-encode the returned next cursor. Null ends the list. |
| POST | `/api/projects` | Create with name, region, edition and optional description. Returns 201 and project summary. |
| GET | `/api/projects/<id>` | Summary plus items with qty, amount, and rate containing only the selected price. |
| PUT | `/api/projects/<id>` | Send version with either the full ordered items array or the complete creation fields to update details. |
| DELETE | `/api/projects/<id>` | Send version to delete that project. |
| GET | `/api/projects/<id>/export` | Single-region XLSX. Optional version query parameter rejects outdated requests. |

The metadata fields are name (1–120 characters), description (up to 500), region (Dhaka, Chattogram, Rajshahi or Khulna) and edition (revised or original). A project can contain up to 3,000 distinct verified or catalog items from the same edition. Each submitted item requires id, qty and updated from the saved line or search result. New lines are priced from the database. Existing lines retain the original rate snapshot. An empty array clears the estimate. Server totals are decimal strings in BDT. Metadata changes preserve the schedule while lines exist.

## Search estimator

Use the existing authentication and workspace headers. Searches return items, total and next. A rate has code, description, context, unit, source URL, verification state, updated timestamp and a four-value rates array. Preserve the server's region order.

| Method | Path | Request |
| --- | --- | --- |
| GET | `/api/search` | Query fields q, edition (default revised) and optional cursor. Up to 16 ranked matches. |
| POST | `/api/search/pdf` | JSON q and edition. Checks saved matches first. Optional section and expand=true for a deliberate online request. A new suggestion is pending. |
| PUT | `/api/rates/<id>` | Existing full verification form. Optional remember_search associates a keyed query fingerprint with the verified rate. |
| POST | `/api/estimate` | JSON edition and items. Each item needs id and qty. Returns authoritative rates, line amounts and totals. With recover=true, missing IDs are listed separately. |
| POST | `/api/estimate/export` | Same body with each item's updated version from the library. Returns a three-sheet Excel download. A stale, pending or deleted rate produces HTTP 409. |

Example price request using one current catalog ID.

```json
{"edition":"revised","items":[{"id":1,"qty":"2.5"}]}
```

The estimator does not accept client-supplied prices or overwrite database rates. Export uses the existing authenticated request headers and returns a binary attachment. The projects UI uses the search endpoints and the project routes above. The two /api/estimate endpoints preserve the original four-region API. Legacy endpoints below remain for existing API clients.

## Original route inventory

| Method | Path | Behavior |
| --- | --- | --- |
| GET | `/` | Web workspace and client token |
| GET | `/static/<path>` | Bundled assets |
| GET | `/api/health` | New public liveness response with status and service |
| GET | `/api/config` | Library statistics, key slot flags, model, sections, editions, zones and current job |
| POST | `/api/probe` | Request one known price from an original PWD chapter using Gemini |
| GET | `/api/rates` | Search with q, edition, section, state and cursor. Up to 30 entries, total and next cursor |
| POST | `/api/rates` | Create an approved rate |
| GET | `/api/rates/<id>` | One rate |
| PUT | `/api/rates/<id>` | Edit a rate using its current updated value |
| DELETE | `/api/rates/<id>` | Delete with the current updated value in the JSON body |
| POST | `/api/inspect?format=xlsx` | Validate an Excel file and return worksheet mappings. Use format=xls for legacy input |
| GET | `/api/mapping` | All mapped sheets or a single preview with sheet and header indexes |
| POST | `/api/start` | Submit sheets, edition, zone and online flag for background processing |
| GET | `/api/status` | Progress, state, counts, timing, call count and messages |
| GET | `/api/items` | Estimate rows with optional q, state and cursor |
| POST | `/api/choose` | Apply or clear a rate and optionally remember a match or apply to duplicates |
| POST | `/api/retry` | Retry unresolved lines or refresh one ID, optionally specifying section |
| POST | `/api/stop` | Request cancellation and retain completed work |
| DELETE | `/api/job` | Release the workspace |
| GET | `/api/template` | Excel input template |
| GET | `/api/export` | Completed four-sheet Excel output |

Hosted HTTP Basic adds an outer 401 response. Existing authorized application operations keep their formats and original request checks. API errors use a JSON object with an error field. The template and report endpoints are binary Excel downloads.
