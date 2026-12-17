# Deploy RateDesk on Render Free

This is a Flask web service with a browser interface at `/`. It serves its API on the same HTTPS origin under `/api/`. No frontend build or linked GitHub account in Render is required.

## 1. Choose how to keep prices

The ZIP contains the original `ratedesk/catalog.json.gz` with 1,926 selected Bangladesh PWD E/M second-revision rates. The catalog is public when you push this repository. Uploaded and generated workbooks are handled in application RAM. Opening an Excel file still sends it to the server. Closing a job, losing a worker, redeploying or letting the service sleep clears its in-memory data.

**For rates that survive restarts**, use a [Neon Free](https://neon.com/pricing) PostgreSQL project. Sign up for the Free tier, create a project near Singapore if available, and select **Connect**. Select the database and a role with permission to create a schema. Copy the full PostgreSQL connection string including TLS settings. Use the direct URL for migration and the pooled URL for the service if available. Point both URLs at the same database and branch. Treat them like passwords. There is no need to create tables manually.

- **Only the supplied catalog is needed initially.** Set `DATABASE_URL` in Render. The app populates a fresh database once, before serving requests.
- **You already changed rates on Windows.** Follow the next section **before the first start** against the new database. Changes on a PC are never automatically uploaded. A migration transfers the exact library, including deletions, pending rates, IDs and remembered matches.
- **You want to try Render without a second account.** Omit `DATABASE_URL`. SQLite initializes from the catalog on a fresh filesystem. Any new rates, approvals, edits or deletions can disappear after sleep, restart or redeployment. The UI labels this mode **Temporary rates**. Switching databases later does not copy previous data.

Render Free currently spins down after 15 minutes without incoming traffic. Wake-up can take about a minute. A free web service cannot attach a persistent disk. Render's free PostgreSQL offering expires after 30 days. An external Free plan has its own limits. Keep all accounts on their free tiers, use free-quota Gemini keys and review usage and spending controls. No paid disk, scheduler, worker or Redis is required. Use this configuration for light use. Render advises against relying on its free tier for production availability.

### Optional migration from your existing local RateDesk folder

Stop the previous local server. Keep a private backup of the whole old `instance` directory. Open Windows CMD in the **new folder containing app.py**. Substitute the actual path to your **old** database. Use Python 3.12 and an empty database on Neon.

```bat
py -3.12 -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
.venv\Scripts\python.exe migrate_rates.py "D:\Apps\RateDesk\instance\rates.sqlite3"
```

Paste the direct connection URL at the hidden prompt. If a system `DATABASE_URL` is already set, the tool uses it. Run `set "DATABASE_URL="` first to force the prompt. The transfer reads SQLite in read-only mode, checks integrity and source counts, and runs in one target transaction. It refuses to overwrite an initialized RateDesk database. If your service already initialized the target, choose a fresh database, migrate there and change the Render URL. Retain the private backup. **Do not commit a database file or connection URL.**

## 2. Push the source from Windows CMD

Extract the ZIP into a new directory. Use the directory that directly contains `requirements.txt`, `wsgi.py` and `.gitignore`. Keep the hidden files. Open CMD there by entering `cmd` in the File Explorer address bar.

Use the empty public repository you created. If you need to create it again, choose **Public** and leave README, license and .gitignore initialization disabled. For your first push to the empty repository, run the following.

```bat
git init -b master
git remote add origin https://github.com/chowdhury-jamil-jc-787/pwd-price-api.git
git add .
git status --short
```

Inspect the staged names. Include `.env.example`, `.gitignore`, `.python-version`, both Python entry points, Gunicorn config, the catalog, templates, tests, licenses and static files. Exclude `.env`, all secrets, virtual environments, spreadsheets and databases. If a secret was ever published, revoke it and replace it. Adding a .gitignore cannot erase Git history.

```bat
git commit -m "Deploy RateDesk on Render Free"
git push -u origin master
```

Authenticate to GitHub when Git asks. This does not give Render GitHub account access. Verify that `requirements.txt` and `wsgi.py` appear on the GitHub **master** branch at the repository root. Do not upload the ZIP itself. If the repository already contains commits, clone its master branch into a new directory, copy in the extracted files, inspect the diff, then add, commit and push. Do not force-push. If using GitHub's upload screen, check that all dotfiles are included before committing.

## 3. Complete New Web Service

If already on the Render form with your source selected, check the values below. Otherwise select **New → Web Service → Public Git Repository**, enter the repository URL and select **Connect**. Reload or reselect the source after the first push if the branch is missing.

| Render field | Value |
| --- | --- |
| Repository | `https://github.com/chowdhury-jamil-jc-787/pwd-price-api` |
| Name | `pwd-price-api` or an available unique name |
| Language | Python 3 |
| Branch | `master` |
| Region | Singapore |
| Root Directory | Leave empty when app.py is at the repo root |
| Build Command | `pip install -r requirements.txt` |
| Start Command | `gunicorn -c gunicorn.conf.py wsgi:app` |
| Instance Type | Free |
| Advanced → Health Check Path | `/api/health` |
| Pre-deploy command, disk, extra services | Leave empty |

The included `.python-version` selects Python 3.12 with the latest matching patch provided by Render. Remove any conflicting Python override. Gunicorn reads `PORT` at startup and binds to `0.0.0.0`. Render supplies `PORT`, `RENDER` and `RENDER_EXTERNAL_HOSTNAME`. Do not copy a local port into the dashboard.

### Environment

Add each variable separately under **Environment Variables**. Use plain values without wrapping quotes. Generate a strong password locally using the following command or a password manager.

```bat
py -3 -c "import secrets; print(secrets.token_urlsafe(32))"
```

| Name | What to enter |
| --- | --- |
| `RATEDESK_PASSWORD` | Required for hosted startup. Paste the generated random value, at least 24 printable ASCII characters, and save it privately. |
| `DATABASE_URL` | Recommended for durable pricing. Full Neon Free PostgreSQL connection URL including TLS settings. Omit for temporary SQLite. |
| `GEMINI_API_KEY_1` | First Gemini API key for live lookup. The library works with no keys. |
| `GEMINI_API_KEY_2`, `GEMINI_API_KEY_3`, `GEMINI_API_KEY_4`, `GEMINI_API_KEY_5` | Additional keys, one per variable. Omit unused slots. |
| `GEMINI_MODEL` | Default `gemini-3.1-flash-lite` |
| `GEMINI_BATCH_SIZE` | Default `6` |
| `GEMINI_MIN_INTERVAL` | Default `5` seconds |
| `LOAD_CATALOG` | Default `1`. Applies only when initializing storage. |
| `SESSION_MINUTES` | Default `15` on the hosted service |
| `EXTRA_HOSTS` | Optional comma-separated exact custom hostnames without scheme, paths or ports. Omit for Render's URL. |

Leave defaulted variables unset unless changing them. Keep credentials in Render and a password manager. Never paste them into the GitHub repo, a public frontend, this guide, logs or a URL. Five keys provide backup credentials. The original retry rules still pause on quota limits.

Select **Deploy Web Service**. Check logs for successful installation, Gunicorn listening on the assigned port and a worker starting. Wait for **Live**, then copy the real HTTPS origin at the top of the service page. It can differ from the example below. Open that address, sign in with username `ratedesk` and your generated password. A private browser window makes it easier to clear cached HTTP Basic credentials when done. Keep access limited to trusted operators. Everyone with this password shares one editable rate library and the same Gemini quota.

## 4. Test using Windows CMD

From the extracted source directory, replace the example host with the exact Render URL. Do not include a final slash or /api in BASE.

```bat
set "BASE=https://pwd-price-api.onrender.com"
curl.exe -i --max-time 150 "%BASE%/api/health"
curl.exe -i "%BASE%/api/config"
py -3 smoke_test.py "%BASE%"
```

Expect health HTTP 200 with `{"service":"pwd-price-api","status":"ok"}`. The anonymous config request should return HTTP 401. The script prompts privately for the password, obtains the app token, opens an isolated workspace, tests configuration, searches revised code 6.1.1.1 and validates the Excel template. The unmodified starter catalog has 1,926 rates and four prices of 1223, 1223, 1221 and 1221 BDT for that code. The script uses only the Python standard library.

To exercise a real upload, use a non-confidential workbook with standard headers. Replace the path with the location on your PC. This lookup disables Gemini, checks the exported Excel archive in memory and clears its own job.

```bat
py -3 smoke_test.py "%BASE%" --workbook "%USERPROFILE%\Downloads\Electrical_BOQ.xlsx"
```

To make one live Gemini reference lookup, run the next command or use **Settings → Test PDF lookup**. This uses API quota and requires a working key.

```bat
py -3 smoke_test.py "%BASE%" --probe
```

For a full pricing check, upload the same BOQ in the browser, choose the second revision and all four regions, and enable Gemini. With the untouched starter catalog, the ten-item Electrical_BOQ.xlsx has seven direct matches and three missing codes. Review new suggestions before approval. Re-upload after approval, then repeat after a restart to verify durable storage.

## 5. Updates and failure recovery

Public Git URL services require a manual redeploy. After pushing changes to master, choose **Manual Deploy → Deploy latest commit**. Finish open estimates before a deploy.

| Symptom | Check |
| --- | --- |
| Repository or branch unavailable | Confirm the first commit was pushed, repository is public and master exists. |
| Missing requirements.txt or wsgi | Move extracted contents to the repo root or set Root Directory to the actual subfolder name. |
| Worker fails to start | Check password length, database permissions, URL, TLS and runtime. Do not print secrets. |
| Health succeeds but config fails | Health checks process availability only. Use the authenticated script to check database access. |
| 401 / 403 / 410 | Check login, refresh the whole page to obtain a new request token, or re-upload an expired job. |
| 400 invalid host | Use the exact service URL. Add custom hostnames to EXTRA_HOSTS. |
| Slow first request or loading page | Wait for wake-up and repeat the health command. PostgreSQL can wake independently. |
| Lost edits after a restart | Verify PostgreSQL is shown in Settings and DATABASE_URL points to the correct persistent branch. |
| Job interrupted or out of memory | Re-upload a smaller BOQ, close inactive estimates and avoid overlapping large exports. Keep one worker. |
| Gemini cannot read the PDF | Confirm the model, key, project limits, URL and document size. Check prices manually before approval. |

## Operational references

- [Render public Git URL and port binding](https://render.com/docs/web-services)
- [Free instance limits](https://render.com/docs/free)
- [Environment configuration](https://render.com/docs/configure-environment-variables)
- [Render health checks](https://render.com/docs/health-checks)
- [Manual deploys](https://render.com/docs/deploys)
- [Python version selection](https://render.com/docs/python-version)
- [Neon connections](https://neon.com/docs/get-started/connect-neon)
- [Neon plans](https://neon.com/pricing)
- [GitHub instructions for existing local code](https://docs.github.com/en/migrations/importing-source-code/using-the-command-line-to-import-source-code/adding-locally-hosted-code-to-github)
