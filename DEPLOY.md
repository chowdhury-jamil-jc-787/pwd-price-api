# Update the existing Render website

Keep your current GitHub repository, master branch, Render service, login, environment variables and database. The build and start commands are unchanged. There is no need to initialize Git again or create another service.

## Before updating

- Finish any work still open in the old interface. A new deploy replaces the server process.
- If your existing site uses PostgreSQL, keep the same DATABASE_URL. All existing tables are reused. Leave the migration script alone.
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
git commit -m "Replace workbook upload screen with regional rate search and estimation"
git push origin master
```

If GitHub rejects a workflow file, sign in with a Git credential that can update workflows. Alternatively omit the optional workflow and use Render's manual deploy option. Never force-push to resolve a branch conflict.

**Manual option** — Use **Manual Deploy → Deploy latest commit** on the existing Render service. No new website or account connection is needed.

## Check the update

A successful Actions request means Render accepted a deployment. Check Render's Events and logs until the commit is live. Open the same URL and refresh with Ctrl+F5 if necessary. Use your existing username and password.

- Search `1.1.1.2`, click Add and enter 10.
- Search `6.1.1.1`, click Add and enter 5.
- With the unchanged starter rates the totals are BDT 18,475 for Dhaka, 18,415 for Chattogram and 18,215 each for Rajshahi and Khulna.
- Download Excel and compare all four Summary values. Use Settings to test live Gemini access if desired.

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
