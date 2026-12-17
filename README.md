# RateDesk · Project estimates

Use the same Render service and GitHub repository. Follow [DEPLOY.md](DEPLOY.md) for the update. Keep your existing PostgreSQL DATABASE_URL for persistent projects and pricing. On startup RateDesk adds a projects table and an index automatically. Existing prices, approved matches, and the 1,926-entry starter catalog are preserved.

## Workflow

1. Open **Projects → Create project**. Choose Dhaka, Chattogram, Rajshahi or Khulna, then enter a project name, schedule edition and optional description. Click **Create & continue**.
2. Search by PWD code, name or specification. Try `1.1.1.2` or `LED light`. Click the item name for its specification and official PDF page.
3. Choose **Add** and enter a positive quantity. Each PWD record can appear once in the project. Select **Added** to jump back to the quantity. Each line amount is rounded half up to two decimals before summation. Quantities support eight whole digits and six decimals. The limit is 3,000 items per project.
4. Wait for **Saved**. The project stores item details and original regional prices so edits to the rate library leave earlier estimates intact. To refresh one item, remove it, wait for **Saved**, then search and add it again.
5. **Download Excel** creates the file in memory. The Estimate sheet has only the selected region’s unit rates, quantity formulas and total. References includes specifications, chapter numbers and PDF links. No Excel upload is needed.
6. Return to **All projects** to search by name, description or region. The actions are View, Edit, Download Excel and Delete. View opens a read-only estimate. Edit opens the estimator. Use **Project details** to change the name, description or region. Changing region recalculates existing lines from saved prices. Schedule changes require an empty project. Clearing a bill keeps the project. Confirming project deletion removes the whole estimate.

## Data and access

- All operators using the same deployment share projects, prices and the login. A version check prevents stale tabs from overwriting another edit. If a conflict appears, copy any unsaved changes before reopening the saved revision.
- The project screen and Excel use one region. The rate library and its verification form retain all four regional values. The original API is available for existing integrations. See [API.md](API.md).
- The search box checks saved rates first. When configured, submitting a search with no matches or choosing **Search PDFs** requests a Gemini lookup. Only send public search terms. Verify suggested rates and units against the official PWD document before approving. Missing PDF data or quota limits can require manual entry.
- Local SQLite stores data in `instance/rates.sqlite3`. Back up the file with the server stopped. On Render use the existing PostgreSQL database. Without DATABASE_URL, local projects and rate changes can disappear. The original migrate_rates.py tool transfers only a legacy rate library to an empty database. It does not transfer projects and is unnecessary for an in-place update.
- Old browser-only estimation drafts were never stored in the database. Download them before deploying the new version.

## Windows and development

Double-click `Start_RateDesk.bat` or use CMD with Python 3.12 installed.

```bat
py -3.12 -m venv .venv
.venv\Scripts\activate
python -m pip install -r requirements.txt
if not exist .env copy .env.example .env
python app.py
```

Run `python -m unittest discover -s tests -v` in the same environment. Tests use isolated databases and simulated Gemini responses. Hosted authentication is required by the Gunicorn entry point.

[Official PWD schedules](https://ss.pwd.gov.bd/sor) · [Second-revised E/M PDF](https://ss.pwd.gov.bd/document/sor/Pwd_Schedule_Of_Rates_EM_2nd_revised.pdf)

