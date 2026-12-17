# Service and API reference

Use [DEPLOY.md](DEPLOY.md) for Windows upload commands, Render field values, database migration and smoke tests.

## Scope and architecture

RateDesk runs one Flask app for the UI and API. Its original client uses same-origin requests. The hosted entry point is `wsgi:app`. The Windows launcher uses Waitress on loopback. Gunicorn starts one process with four request threads. The original request token, jobs, cancellations and Gemini pacing lock belong to that process. Extra Gunicorn workers, automatic process recycling or multiple service replicas can lose the current workspace. The server permits two hosted workspaces, a single active pricing worker and one large import or export operation at a time. A queued job can wait while an earlier job is paused for quota. Use Stop or Clear to release it.

The original catalog, PWD source list, workbook engine, regional pricing arithmetic, Gemini URL validation and original tests are included. Rate and approval storage now supports either SQLite or PostgreSQL. An initialized PostgreSQL database uses the `ratedesk` schema and loads candidate rates in batches of up to 400 item groups. Connections close before Gemini calls and quota waits. The SQL lookup returns candidates to the same compatibility checks as the local library. New rates are stored in hundredths of a taka and public responses keep the region order Dhaka, Chattogram, Rajshahi, Khulna.

The hosted interface is meant for a trusted operator or small trusted team. All operators share one password and library. Public endpoints are internet-reachable. Only the health check allows anonymous access. There is no cross-origin browser access policy for an unrelated frontend. Use the included same-origin UI or an authenticated server client. An API client must keep credentials private.

## Request sequence

1. Call `GET /api/health` without credentials to check the worker. This does not consume Gemini or database quota.
2. On Render send HTTP Basic authentication with user `ratedesk` and your generated password on every other request. Use HTTPS. Load `GET /` and read the content of `<meta name="ratedesk">`. The local loopback launcher skips HTTP Basic.
3. Send this token as `X-RateDesk` with a fresh 32-character lowercase hexadecimal `X-Workspace` ID on every subsequent API request. Reuse that ID for the entire estimate. The existing web client manages both headers. A new worker requires a new token and upload. Do not disclose or log these headers.
4. For uploads, send workbook bytes directly as `application/octet-stream`. For JSON operations, set `Content-Type: application/json`. For an executable example see [smoke_test.py](smoke_test.py).

## Route inventory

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

## Verification included in this release

- A clean Python 3.12 Linux installation passed dependency checks and Gunicorn boot with a non-default port.
- The 15 original tests and four hosted deployment tests passed. They cover the original calculations, four-region order, duplicate handling, remembered matches, review, exports, cancellation, key handling, host validation and authentication.
- Eight original workflow tests also passed against an isolated PostgreSQL 16 server. A SQLite transfer preserved 1,926 rates and a remembered match. A repeated transfer was refused.
- With a fresh catalog and Gemini off, the ten-line electrical BOQ returned seven library matches and three review lines. A separate 15,000-line workbook of compatible pendant-light entries completed an all-region export. Observed Linux Gunicorn worker peak for that run was approximately 215 MiB. File content and concurrency affect memory. This is not a guarantee for every workbook.
- Browser checks exercised login, pricing, the library, settings and Excel export at widths from 320 to 1360 pixels.
- The checks ran locally with actual SQLite, PostgreSQL and Gunicorn. Automated AI tests used simulated Gemini responses. Render, Neon and a live Gemini key still require verification with your account settings. This package does not deploy any external service itself.

Run the offline suite from the project root using `python -m unittest discover -s tests -v` after installing requirements. Run it in a local environment without Render's system variables. For hosted checks use [DEPLOY.md](DEPLOY.md).
