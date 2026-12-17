# RateDesk

**Deploy on Render Free** using [the step-by-step deployment guide](DEPLOY.md). It includes Windows CMD commands for GitHub, pricing data migration, the public Git URL form, environment variables and API tests. See [API and verification notes](API.md) for endpoints, architecture and test coverage.

RateDesk prices Bangladesh PWD E/M bills of quantities. Upload Excel, confirm column mappings, choose a schedule edition and region, review uncertain matches and download a new Excel report. The app checks its rate library before asking Gemini to read public PWD PDFs by URL. The same code runs locally using SQLite or online with optional PostgreSQL.

## Start on Windows

1. Install 64-bit Python 3.12 with the Python launcher or Python on PATH. The code requires Python 3.10 or newer. Extract the entire ZIP to a writable private folder. Open the extracted folder in VS Code.
2. Copy `.env.example` to `.env` and open the copy. Paste keys after the equals signs on `GEMINI_API_KEY_1` through `GEMINI_API_KEY_5`, one per line. Leave any unused slots empty. Save the file. One valid key is enough.
3. Double-click `Start_RateDesk.bat`. The first launch creates a virtual environment and downloads dependencies. Keep the console window open.
4. Open [RateDesk](http://127.0.0.1:5050) in Chrome, Edge or Firefox. If you changed PORT, use that port instead.
5. Open **Settings** and choose **Test PDF lookup**. This sends one public reference query to Gemini. It checks the original 2022 lighting chapter, item 6.1.1.1, against four known unit rates. It does not transmit a workbook or write to the library.
6. Stop the server with Ctrl+C. Restart after editing .env. If a key is missing or the connection test fails, you can still work in library-only mode.

The app uses a local web interface with bundled styles, icons and fonts. No Node installation or separate database server is required. Do not publish the .env file or include it in a shared ZIP after filling in keys.

### Manual start in Windows CMD

Run these commands inside the extracted RateDesk folder.

```bat
py -3 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe app.py
```

### macOS or Linux

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python app.py
```

## Price a workbook

1. Select **Excel template** for a blank template, or drop your own `.xlsx` or `.xls` file onto **New estimate**.
2. Check each selected sheet and its header row. Quantity and either a PWD code or an item description are required. Map units and specifications whenever available. Use only actual schedule identifiers in the PWD code field. Leave ordinary serial numbers unmapped. Enter codes as text to preserve trailing zeros.
3. Select **2022 E/M • 2nd revised** or **2022 E/M • Original** as required by your tender. Check any separate amendments, including lift schedules, independently. The app never switches editions on its own. Select all four regions or a single region.
4. Toggle **Gemini lookup** off to skip external model calls. It defaults on when a key is present. Remove confidential or personal details from item text before enabling it. Click **Start pricing**.
5. Use **Review** to see a suggested rate, compare it with the linked source, search the library or refresh a single row with a selected chapter. Approve only after verifying the item, full parent scope, units, specifications and four rates. You can apply one decision to identical rows and remember an exact mapping. Short generic descriptions should stay unremembered unless they always identify one product.
6. **Download Excel** creates a fresh four-sheet workbook. **Clear** removes the active estimate from server memory. Approved library entries remain available for future uploads. During a quota wait, **Stop lookup** lets you export the completed subset after the current network call returns.

### Quick offline check

Download the template, enter these fields in the first blank row, and choose the second-revised schedule with Gemini disabled.

| PWD Code | Item description | Unit | Qty |
| --- | --- | --- | ---: |
| 6.1.1.1 | 15W compatible pendant fitting, lamp excluded | Each | 2 |

The catalog rate for Dhaka is BDT 1,223 per fitting and the amount is BDT 2,446. In the original 2022 schedule the same code has a different rate. Never assume one price for a broad label like "LED Light" or "Electrical Cable".

### Output and input limits

- **Priced BOQ** contains the mapped items, quantities, regional rates, calculated amounts in BDT, units, PWD codes, price status, and original sheet and row references.
- **Summary** shows each selected region's subtotal and priced and unpriced counts. Unresolved lines have empty prices. An entirely unpriced region has a blank subtotal. Formulas recalculate in Excel when you edit a price or quantity.
- **References** records the schedule item, context when available, PDF file page index, hyperlink and match method. Printed page numbers may differ.
- **Review** lists unresolved input rows and reasons. References and review entries describe the export-time decisions.
- The report is a new standardized workbook. Original styles, drawings, custom formulas, old input prices and unmapped columns are not copied. Recalculate the source file in Excel and save before uploading if it contains quantity formulas. The reader uses cached values. Missing results are flagged.
- Only selected visible sheets are read for pricing. The app skips blank rows, repeated column headings and recognized totals. Section headings and invalid quantities may require review. Macros, encrypted files and .xlsb are unsupported.
- Limits are 10 MiB per upload, 45 MiB expanded XLSX, 160 columns per sheet, 600,000 retained cells and 15,000 BOQ lines. Very large or sparse inputs may need splitting. The local launcher allows four sessions and two background pricing workers. The hosted service allows two sessions and one background pricing worker.

## How pricing and storage work

**Default SQLite catalog.** With DATABASE_URL unset, the first run initializes `instance/rates.sqlite3` from `ratedesk/catalog.json.gz`. It contains 1,926 selected E/M rates from the PWD second-revised schedule. The catalog is a partial, machine-checked reference. Rates and units were compared against text from the corresponding PDF page and ambiguous codes were excluded. Descriptions and parent scopes may be abbreviated. The official documents control. Check the edition, amendments and source before issuing a tender.

Set `LOAD_CATALOG=0` before first launch to start empty. This setting never resets an existing library. To back up the app, stop the process and copy the instance directory to private storage. To initialize a fresh library, stop the server and move the existing instance folder aside first.

**Matching.** The app groups identical item descriptions, PWD codes and units. It checks remembered matches and then unique codes or sufficiently specific exact descriptions within the chosen edition. It checks unit aliases and explicit numeric specifications. Similarity or a generic name alone cannot authorize an automatic match. Library searches include the item, code, scope and unit. Use **Rate library** to add, edit, verify or delete records. Edits invalidate remembered mappings for the changed rate. For an open estimate, use **Clear match** followed by **Recheck library** or **Retry remaining** to recalculate that row after a library change.

**Gemini.** Only misses go online unless you explicitly refresh a row or run the connection test. The original schedule uses individual official chapter URLs in `ratedesk/chapters.json`. The second revision uses its consolidated PDF URL. The app uses Google's URL Context tool with the model configured through environment variables. A successful retrieval of the requested URL, response structure, chapter, item code, PDF page and four positive prices are checked. Successful retrieval cannot establish that every returned number is correct. New AI proposals are stored immediately as **To verify**. They need human approval before inclusion in totals. A proposal matching an existing active price may be applied automatically when its identity checks pass. Conflicting values never silently replace an active record.

The software cannot guarantee access to any remote PDF or complete coverage. A large document can exceed a model's input or rate limits, a link can change, and OCR-free retrieval may miss some tables. Use the official source for manual entry if a chapter is inaccessible. A connection check on a short chapter does not guarantee access to the full revised document.

**Hosting.** The hosted app uses HTTP Basic authentication. Access it only over HTTPS. A deployment sends your file to the server for in-memory processing. Turn off Gemini to skip model calls. Use the local launcher with no DATABASE_URL if the workbook must stay on your PC. On Render, local SQLite changes can disappear after sleep, restart or redeployment. Set DATABASE_URL before first use for a persistent rate library.

**Privacy.** The supplied Waitress launcher binds to 127.0.0.1. Do not expose it to a public network. Uploads use raw in-memory requests, and XLSX exports use an in-memory writer. Neither the uploaded workbook nor the output file is stored by the app. Your browser saves the downloaded copy wherever you choose. The rate database stores public rate fields, review status, and keyed hashes of item combinations for pending or remembered matches. It has no workbook, quantity, filename, client, or project-history fields. Rate descriptions originate in the schedule, manual entries, or Gemini responses. Only enter public information in these fields.

With Gemini enabled, item descriptions, mapped specification text, PWD codes, units, batch row identifiers and public PDF links are sent to Google. The app omits the actual Excel file, original sheet names, quantities and project headers. Any confidential data you put within mapped text could be sent to Google. See Google's unpaid service terms before using a private BOQ. For local-only use, disable Gemini and do not run the connection test.

**Sessions.** Refreshing the same tab can reconnect while the server is running. Inactive completed estimates and unsubmitted mappings expire after SESSION_MINUTES (60 locally and 15 hosted by default), with periodic cleanup. A running job can wait in RAM beyond this period. Stop or clear jobs when finished. Re-upload after a server restart, crash or expired session. Rates survive restarts only when their database persists. Avoid deploying multiple processes, upload-buffering proxies or disk-based middleware if you require in-memory sessions.

**Keys and limits.** Distinct keys are used in order as backups for rejected credentials. HTTP 429 pauses the job and does not rotate keys. Daily limits use Pacific time. The app observes retry hints and retries transient failures up to four times per batch. The server must remain running to resume automatically. On continuing failures, use **Retry remaining**. Lower GEMINI_BATCH_SIZE or raise GEMINI_MIN_INTERVAL to reduce load. API quotas belong to the Google project. Multiple keys do not multiply a project's quota. Your own Google account determines billing and model availability.

## Maintenance

- `wsgi.py`, `gunicorn.conf.py` and `ratedesk/hosting.py` provide the hosted entry point, worker settings, authentication and storage selection.
- `ratedesk/postgres.py` and `migrate_rates.py` enable PostgreSQL and importing a private local library.
- `smoke_test.py` checks a running service from Windows CMD.

- `app.py` contains the HTTP endpoints and the Waitress launcher.
- `ratedesk/excel.py` reads workbook data, maps columns and generates reports.
- `ratedesk/jobs.py` handles the in-memory worker, queue and approvals.
- `ratedesk/rates.py` defines SQLite, unit checks, lookup rules and the revised PDF URL.
- `ratedesk/gemini.py` handles the API, URL validation and retries.
- `templates/index.html` and `static/` contain the user interface. Inter and Lucide license texts are in `licenses/`.

Run the local tests from the project directory. They use temporary databases and simulated Gemini responses, so your configured keys remain unused.

```bat
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

## Reference links

- [PWD Bangladesh schedule directory](https://ss.pwd.gov.bd/sor)
- [Original E/M chapters](https://ss.pwd.gov.bd/sor/sordownload/2)
- [E/M second-revised schedule](https://ss.pwd.gov.bd/document/sor/Pwd_Schedule_Of_Rates_EM_2nd_revised.pdf)
- [Google AI Studio keys](https://aistudio.google.com/apikey)
- [Project rate limits](https://aistudio.google.com/rate-limit)
- [Gemini URL Context](https://ai.google.dev/gemini-api/docs/url-context)
- [Gemini API terms](https://ai.google.dev/gemini-api/terms)

The source PDF used to cross-check the starter rates had SHA-256
`2c9b4debdaa625cb1cf3879e65560aaec263a9caaefa3c7ab2743652fa76e068`.
