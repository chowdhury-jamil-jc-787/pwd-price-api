# RateDesk • Regional cost estimator

This update goes into the current RateDesk repository and uses your existing Render service. [See the in-place update steps](DEPLOY.md). It keeps the same server, API authentication, price database, Gemini keys and 1,926-entry starter catalog. There is no schema migration.

## Price a bill of quantities

1. Open **Estimate** and check the PWD schedule edition. The default is 2022 E/M, second revision.
2. Type a code, name or specification. For example, search for `1.1.1.2`, `LED light` or `15 W pendant`. Search results include all four regional rates. Click the item name for the full scope, unit and official PDF page.
3. Select **Add** and enter the quantity. Each distinct PWD entry appears once. Select **Added** to return to its quantity. The table shows the unit rate and line amount for Dhaka, Chattogram, Rajshahi and Khulna. The cards show separate totals in BDT. An invalid quantity blocks export until corrected.
4. If no item matches, submit the search to request one specific PWD item from Gemini. **Search PDFs** also lets you explicitly request an online match. Compare any proposed entry against its source and verify its four rates before adding it. Settings shows whether your keys are configured. A missing code, multiple plausible matches, an inaccessible PDF or a quota limit may require a more specific search or manual entry in **Rate library**.
5. Choose **Download Excel**. The Estimate sheet contains quantities, all regional prices, formulas and totals. Summary compares all four regions. References contains the specification, chapter and PDF links. The website requires no spreadsheet upload.

The current draft stays in this tab's session storage. Refreshing retrieves current library rates for its saved IDs. Clear removes the draft. Save an Excel copy before closing the tab or changing schedule editions. No estimate history is written to the server. The web app checks prices again before export. If a colleague changed a rate, refresh and inspect the totals first.

## Pricing and privacy

All prices are in BDT. A quantity may contain up to eight whole digits and six decimal places and must be positive. Each regional amount is rounded half up to two decimals before summation. The new estimator supports up to 3,000 distinct entries. All regions remain visible together.

The server holds the catalog, manual entries, pending suggestions and approved rates. It uses the original database tables for keyed matches. The website sends search text to RateDesk. Explicit requests for missing prices send the query to Gemini together with public schedule context. Do not enter private details. AI responses can contain errors. Verify prices, editions, exclusions and units against the official schedule before submitting a tender. The app creates the download in RAM.

## Maintenance

- The new estimator endpoints are in `ratedesk/estimator.py`. See [API.md](API.md).
- The original `ratedesk/gemini.py`, `ratedesk/postgres.py`, `ratedesk/hosting.py` and `ratedesk/jobs.py` remain in place. The original file-based API is retained for compatibility with existing clients.
- Local Windows use is unchanged. Double-click `Start_RateDesk.bat` or run your existing Python environment and `python app.py`. Keep your local .env private.
- Run the unit tests with `python -m unittest discover -s tests -v` in the local project environment. They use private test databases and simulated Gemini calls.
- [PWD schedule directory](https://ss.pwd.gov.bd/sor) · [Second-revised E/M PDF](https://ss.pwd.gov.bd/document/sor/Pwd_Schedule_Of_Rates_EM_2nd_revised.pdf) · [Gemini quota](https://aistudio.google.com/rate-limit)
