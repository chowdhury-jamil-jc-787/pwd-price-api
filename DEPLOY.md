# Update the existing Render website

Keep your current GitHub repository, master branch, Render service, login, environment variables and database. The build and start commands are unchanged. There is no need to initialize Git again or create another service.

## Before updating

- Download any unfinished browser-only estimates from the old site first. A new deploy replaces the server process.
- If your existing site uses PostgreSQL, keep the same DATABASE_URL. RateDesk creates its projects table and index automatically. The existing database user needs permission to create tables in the ratedesk schema. Leave the migration script alone.
- If your existing website reports **Temporary rates**, its SQLite edits can disappear on redeployment. Save any custom prices first. The bundled 1,926 rates return when a fresh database initializes with the default LOAD_CATALOG setting.
- Keep the working Git folder and its hidden .git directory. Back up any local changes and keep .env and instance/ private.

## Enable push-triggered deployment once, if needed

If pushes already deploy the website automatically, keep that setup. Leave the optional repository secret below unset to avoid duplicate deployments.

Render's **Public Git Repository URL** connection normally needs a manual deployment. The included GitHub Actions workflow can request a deployment from your existing Render service without connecting Render to your GitHub account.

1. Open the current Render web service. In **Settings → Deploy → Deploy Hook**, copy the **secret** hook URL. Do not share it or paste it into any source file.
2. In the same GitHub repository, open **Settings → Secrets and variables → Actions → New repository secret**.
3. Enter the name `RENDER_DEPLOY_HOOK_URL`, paste the URL as the value and save it. This is a GitHub Actions secret. No additional Render environment variable is needed.
4. Confirm GitHub Actions is enabled. The included workflow runs on pushes to master. It sends only a deployment request and needs no source checkout or write permissions. It does not create any service. If the secret is missing, it skips the request.
5. If you set the hook after pushing, open **Actions → Update existing RateDesk service → Run workflow** on master or deploy the latest commit manually in Render.

## Replace files and push

Extract the archive directly into the current local repository folder containing app.py. Choose **Replace** for existing files. Include the hidden `.github/workflows/ratedesk-render.yml` file. Check that the project is not nested inside an additional folder. Open CMD there.

```bat
git branch --show-current
git status --short
git add .
git diff --cached --name-only
```

Confirm the branch is master and review the staged filenames. Stop if the list contains a real .env, private data or unrelated local changes. Then run the following.

```bat
git commit -m "Add saved projects and single-region Excel estimates"
git push origin master
```

If GitHub rejects a workflow file, sign in with a Git credential that can update workflows. Alternatively omit the optional workflow and use Render's manual deploy option. Never force-push to resolve a branch conflict.

**Manual option** — Use **Manual Deploy → Deploy latest commit** on the existing Render service. No new website or account connection is needed.

## Check the update

A successful Actions request means Render accepted a deployment. Check Render's Events and logs until the commit is live. Open the same URL and refresh with Ctrl+F5 if necessary. Use your existing username and password.

- Select **Create project → Dhaka**. Enter a name, keep the default revised schedule, and click **Create & continue**.
- Search `1.1.1.2`, click Add and enter 10.
- Search `6.1.1.1`, click Add and enter 5.
- With unchanged starter rates the Dhaka total is BDT 18,475.00. Wait for **Saved** and reload. Use **View** from the dashboard to check the amounts.
- Download Excel. Verify the single Dhaka rate column and grand total. Check the References sheet for the two official source links.

Optional CMD check from this project folder using your actual URL.

```bat
set "BASE=https://pwd-price-api.onrender.com"
curl.exe -i --max-time 150 "%BASE%/api/health"
py -3 smoke_test.py "%BASE%"
```

Reference values only, if reviewing your existing service settings.

| Field | Existing value |
| --- | --- |
| Runtime | Python 3 |
| Branch | master |
| Root directory | Empty with files at repository root |
| Build | `pip install -r requirements.txt` |
| Start | `gunicorn -c gunicorn.conf.py wsgi:app` |
| Health | `/api/health` |
| Instance | Free |

[Render public repositories](https://render.com/docs/web-services) · [Deploy hooks](https://render.com/docs/deploy-hooks) · [Free service storage](https://render.com/docs/free)


## Environment on the existing service

Keep RATEDESK_PASSWORD, DATABASE_URL and any GEMINI_API_KEY_1 through GEMINI_API_KEY_5 values unchanged. The user name is ratedesk. The password must be a printable ASCII value of at least 24 characters. Keep secrets out of your public repository. Set DATABASE_URL to the persistent PostgreSQL connection URL with TLS before saving real projects. In temporary mode a redeploy can erase projects and custom rates. No additional service is required if PostgreSQL is already configured. Render supplies PORT. The existing optional GEMINI_MODEL, GEMINI_BATCH_SIZE, GEMINI_MIN_INTERVAL, LOAD_CATALOG and EXTRA_HOSTS settings still apply.
