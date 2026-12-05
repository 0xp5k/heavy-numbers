# Heavy Numbers

[heavynumbers.com](https://heavynumbers.com) shows what investment funds hold, from the Form 13F filings they make with the SEC each quarter: which stocks concentrated funds opened, bet big on and sold out, every filer's holdings, and every stock's holders. It is free, has no accounts or tracking, and GitHub Actions rebuilds it every day and Cloudflare serves it.

## What's on the site

- **Discover** (`/`): popular funds' latest filings, then the stocks the most concentrated funds opened, their new 3%+ bets and what they sold out entirely.
- **Funds** (`/funds/<name>/`): each filer's latest holdings with what changed since the quarter before, and its last four quarters.
- **Stocks** (`/stocks/<ticker>/`): who holds each stock and what they did, its last four quarters of 13F holders, and a delayed TradingView price chart. Hovering a stock row anywhere shows its delayed price.
- **Leopold** (`/leopold/`): Leopold Aschenbrenner's Situational Awareness LP, its latest 13F in plain words, with holdings, options and what it sold.
- **Sectors**, **Rankings**, **How this works**, and search over every fund and stock.

## Build it

```sh
SEC_USER_AGENT="Your Name you@example.com" npm run build   # writes out/
npx serve out
```

SEC asks every automated client to identify itself with a name and contact email. The build needs Node 22 or newer, `unzip`, about 3 GB of disk and 8 GB of memory, and no npm packages. Options: `--out <dir>`, `--cache <dir>` (downloads, default `.cache`), `--sets <n>` (data sets to read, default 10), `--no-live` (skip filings made since the newest data set).

## How it works

1. `build/sec.mjs` downloads SEC's ten newest [quarterly 13F data sets](https://www.sec.gov/data-research/sec-markets-data/form-13f-data-sets), about 100 MB zipped each.
2. `build/live.mjs` reads every 13F filed on EDGAR since the newest data set closed, so new filings appear the day after they're made. Parsed filings are cached between runs.
3. `build/model.mjs` builds each filer's report for a quarter (latest original or restatement, plus later new-holdings amendments), fixes filings made in thousands of dollars and single lines valued 50 times off every other filer's price (pence, agorot), drops options filed as share positions, pairs positions across quarters and detects stock splits.
4. `build/build.mjs` picks the newest quarter with at least 1,000 filers. While that quarter is still being filed, a filer that hasn't filed it yet shows its report for the quarter before, and Discover reads only the funds that have. It labels securities from `data/security-reference.json` plus [OpenFIGI](https://www.openfigi.com/) for new CUSIPs (with reviewed fixes in `data/security-overrides.json`), merges filers that moved to a new CIK (`data/manager-continuity.json`), gets sectors from SEC industry codes (`build/sectors.mjs`), and keeps four quarters of history.
5. `build/render.mjs` writes about 16,000 pages (about 840 MB, inside Cloudflare's free limit of 20,000 files) using `site/`.

## Run your own copy

1. Fork the repository and change `name` in `wrangler.jsonc` if you like.
2. Under Settings → Secrets and variables → Actions, add `SEC_USER_AGENT`, plus `CLOUDFLARE_API_TOKEN` (from Cloudflare's "Edit Cloudflare Workers" token template) and `CLOUDFLARE_ACCOUNT_ID`. `OPENFIGI_API_KEY` is optional and speeds up ticker lookups.
3. Run the **Site** workflow once by hand; after that it runs daily. The site appears at `<name>.<your-subdomain>.workers.dev`.
4. For a custom domain, add it to the Worker under Domains & Routes in Cloudflare, and set the `SITE_URL` environment variable on the build step to its address.

## What it is not

These numbers describe what funds reported, about 45 days after each quarter ends. They are not a signal to copy: when lists like Discover's were tested against the S&P 500 over 2024 to 2025, none beat a random stock the same funds held, and a fund's good year did not predict its next one. Not investment advice.

The code is MIT licensed (see LICENSE). The data is public SEC filings. Prices are TradingView widgets loaded in the reader's browser.
