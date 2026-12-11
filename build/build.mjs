#!/usr/bin/env node
// Builds Heavy Numbers from SEC 13F filings. No server or database: the output is plain files for a static
// host. Usage:
//   SEC_USER_AGENT="Name you@example.com" node build/build.mjs [--out out] [--cache .cache] [--sets 6] [--no-live]
// The run downloads the ten newest quarterly data sets (about 100 MB each) and reads every 13F filed since
// the newest one ends straight from EDGAR. It shows the latest quarter with at least 1,000 filers, compares
// each filer with its quarter before, keeps four quarters of history, and writes every page.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { listDataSets, fetchDataSet, pruneDataSets, fetchTickers, fillSic, readJson } from './sec.mjs';
import { listLiveFilings, readLiveFilings } from './live.mjs';
import { readFilings, selectReports, latestQuarter, priorQuarter, readHoldings, buildBooks, pairPositions, detectSplits, changeOf, holdingsReturn, CONCENTRATED, BIG_BET } from './model.mjs';
import { stockBenchmarks, fundSkill, shrinkSkill, SKILL } from './skill.mjs';
import { selectReferenceEntry } from './reference.mjs';
import { stockSector, SECTORS } from './sectors.mjs';
import { placeText } from './places.mjs';
import { displayName as titleCase } from './names.mjs';
import { renderSite } from './render.mjs';
import { stakeFilings, capitalRaised } from './disclosures.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const { values: args } = parseArgs({ options: { out: { type: 'string', default: 'out' }, cache: { type: 'string', default: '.cache' }, sets: { type: 'string', default: '10' }, live: { type: 'boolean', default: true } }, allowNegative: true });
const log = (...parts) => console.log(new Date().toISOString().slice(11, 19), ...parts);

// 1. Filings: the data sets, then anything filed since the newest one ends.
const sets = (await listDataSets()).slice(0, Number(args.sets));
pruneDataSets(sets, path.join(args.cache, 'sec'));
const dirs = [];
for (const set of sets) { log('data set', set.file); dirs.push(await fetchDataSet(set, path.join(args.cache, 'sec'))); }
const filings = await readFilings(dirs);
const live = args.live ? await readLiveFilings(await listLiveFilings(sets[0].end), path.join(args.cache, 'live'), log) : [];
for (const { filing } of live) filings.set(filing.accession, filing);
const reports = selectReports(filings);
const period = latestQuarter(reports);
const periods = [period]; // newest first: the quarter shown, then the quarters skill is measured over
while (periods.length < 1 + SKILL.quarters) periods.push(priorQuarter(periods.at(-1)));
const [, prior] = periods;
const reportsOf = p => reports.get(p) ?? new Map();
// A quarter still being filed: under 90% of the quarter before's filers so far.
const partial = reportsOf(period).size < 0.9 * reportsOf(prior).size;
log(`quarter ${period}: ${reportsOf(period).size} filers${partial ? ' so far' : ''}; ${prior}: ${reportsOf(prior).size}; live filings ${live.length}`);
const wanted = new Set(periods.flatMap(p => [...reportsOf(p).values()].flatMap(r => r.accessions)));
// Options are shown for each filer's latest report only: the quarter shown, or the one before for a filer not in yet.
const optionsWanted = new Set([...reportsOf(period).values(), ...(partial ? [...reportsOf(prior).values()].filter(r => !reportsOf(period).has(r.cik)) : [])].flatMap(r => r.accessions));
const { securities, rows, options: optionRows } = await readHoldings(dirs, wanted, live, optionsWanted);
live.length = 0;

// 2. What each security is: the committed OpenFIGI reference, plus a cache for CUSIPs it lacks.
const reference = readJson(path.join(root, '..', 'data', 'security-reference.json'), { entries: {} }).entries;
const overrides = readJson(path.join(root, '..', 'data', 'security-overrides.json'), { entries: {} }).entries;
const figiFile = path.join(root, '..', 'data', 'cache', 'figi.json');
const figi = readJson(figiFile, {});
const rowCount = new Map();
for (const r of reportsOf(period).values()) for (const accession of r.accessions) for (const i of rows.get(accession)?.idx ?? []) rowCount.set(i, (rowCount.get(i) ?? 0) + 1);
// A CUSIP OpenFIGI had no US ticker for is asked again a week later: a new CUSIP (an IPO, a reorganization
// such as Rocket Lab's) often gets its US listing in OpenFIGI only after the first filers report it.
const today = new Date().toISOString().slice(0, 10), weekAgo = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
// Only listed kinds (or unknown ones) are asked again; bonds, warrants and units rarely gain a US ticker.
const LISTED = new Set([null, undefined, 'stock', 'adr', 'etp']);
const stale = cusip => !figi[cusip]?.ticker && LISTED.has(figi[cusip]?.kind) && !((figi[cusip]?.checked ?? '') > weekAgo);
const wantsLookup = cusip => reference[cusip] ? !reference[cusip].ticker && LISTED.has(reference[cusip].kind) && (!(cusip in figi) || stale(cusip)) : !(cusip in figi) || stale(cusip);
const unknown = securities.map((s, i) => [s.cusip, rowCount.get(i) ?? 0]).filter(([cusip, n]) => n >= 5 && !overrides[cusip] && wantsLookup(cusip)).sort((a, b) => b[1] - a[1]).slice(0, 2500).map(([c]) => c);
if (unknown.length) {
  log(`OpenFIGI: ${unknown.length} new CUSIPs`);
  await fetchFigi(unknown, figi);
  writeFileSync(figiFile, JSON.stringify(sortKeys(figi)) + '\n');
}
for (const s of securities) {
  const entry = overrides[s.cusip] ?? (reference[s.cusip]?.ticker ? reference[s.cusip] : figi[s.cusip]?.ticker ? figi[s.cusip] : reference[s.cusip] ?? figi[s.cusip]) ?? null;
  s.ticker = entry?.ticker ?? null;
  s.kind = entry?.kind ?? null;
  s.label = entry?.name ? titleCase(entry.name) : titleCase(s.name);
}
const isStock = s => s.kind === 'stock' || s.kind === 'adr';
// ETFs and listed funds get pages too, but stay out of the stock lists, sectors and skill: they are not stock picks.
const isEtf = s => s.kind === 'etp' || s.kind === 'fund';
const hasPage = s => isStock(s) || (isEtf(s) && !!s.ticker);
// A ticker's CUSIPs (the one before a reorganization, the ADR beside the ordinary shares) share one page.
const tickerKey = s => s.ticker && `${isEtf(s) ? 'etf' : 'stock'}:${s.ticker}`;
const pageKey = i => tickerKey(securities[i]) || i;
// Cloudflare's free plan serves at most 20,000 files, so only ETFs held by 50+ filers or any concentrated fund get a
// page (about 2,250); the rest still show, unlinked, in fund holdings.
const ETF_PAGE_FILERS = 50;
const isConcentrated = book => {
  if (book.report.confidential || book.total < CONCENTRATED.minValueUsd) return false;
  const n = book.positions.size;
  if (n < CONCENTRATED.minPositions || n > CONCENTRATED.maxPositions) return false;
  let stockValue = 0, fundValue = 0;
  for (const [i, held] of book.positions) { const s = securities[i]; if (isStock(s)) stockValue += held.value; else if (s.kind === 'fund' || s.kind === 'etp') fundValue += held.value; }
  return stockValue >= CONCENTRATED.minStockShare * book.total && fundValue <= CONCENTRATED.maxFundShare * book.total;
};

// 3. Books, oldest quarter first. Each quarter is summarized against the one before for the history
// tables; the newest three are kept whole for the pages.
const continuity = readJson(path.join(root, '..', 'data', 'manager-continuity.json'), { pairs: [] }).pairs;
const books = new Map(), prices = new Map(), successorOf = new Map();
// Each filer's return per quarter from holding its book at the quarter before unchanged, and the S&P 500's
// (SPY's price) for the same quarters.
const SPY = securities.findIndex(s => s.cusip === '78462F103');
const quarterReturns = new Map(), benchmark = new Map(); // cik → Map period → return; period → return
// What each position added to that return, for books of up to 150 positions (the concentrated range).
const quarterContributions = new Map(); // cik → Map period → Map idx → [weight, price move]
// Every stock's price move each quarter, with the value 13F filers held in it at the start (its size).
const stockMoves = new Map(); // period → Map idx → { move, size }
// When each of those books first showed a position, and at what price: the earliest quarter in the data means
// "held at least since then".
const firstSeen = new Map(); // cik → Map idx → { period, price }
const fundHistory = new Map(), stockHistory = new Map(); // cik | pageKey → Map period → summary
const remember = (map, key, p, value) => { if (!map.has(key)) map.set(key, new Map()); map.get(key).set(p, value); };
for (const p of [...periods].reverse()) {
  const built = buildBooks(reportsOf(p), rows);
  for (const r of reportsOf(p).values()) for (const accession of r.accessions) rows.delete(accession);
  books.set(p, built.books); prices.set(p, built.price);
  for (const [cik, book] of built.books) {
    if (book.positions.size > CONCENTRATED.maxPositions) continue;
    let seen = firstSeen.get(cik);
    if (!seen) firstSeen.set(cik, seen = new Map());
    for (const [i, held] of book.positions) if (!seen.has(i)) seen.set(i, { period: p, price: built.price.get(i) ?? (held.shares > 0 ? held.value / held.shares : null) });
  }
  const before = books.get(priorQuarter(p));
  if (before) {
    // A filer whose holdings moved to a successor in this quarter (data/manager-continuity.json): the
    // successor's quarter before is the old filer's book, plus its own when it already filed one.
    for (const pair of continuity) {
      const oldCik = pair.old.cik.padStart(10, '0'), newCik = pair.new.cik.padStart(10, '0'), old = before.get(oldCik);
      if (pair.from !== p || !old || !built.books.has(newCik)) continue;
      const own = pair.includesOwn ? before.get(newCik) : null;
      const positions = new Map([...old.positions].map(([i, held]) => [i, { ...held }]));
      if (own) for (const [i, held] of own.positions) { const q = positions.get(i); if (q) { q.shares += held.shares; q.value += held.value; } else positions.set(i, { ...held }); }
      before.set(newCik, { report: old.report, positions, total: old.total + (own?.total ?? 0), unitFixed: old.unitFixed });
      before.delete(oldCik);
      successorOf.set(`${p}|${newCik}`, pair.old.name);
      // Its history before the move is the old filer's (plus its own, when it filed alongside).
      const oldHistory = fundHistory.get(oldCik), ownHistory = fundHistory.get(newCik);
      if (oldHistory) for (const [q, h] of oldHistory) {
        const mine = pair.includesOwn ? ownHistory?.get(q) : null;
        remember(fundHistory, newCik, q, mine ? { value: h.value + mine.value, positions: h.positions + mine.positions, opened: null, sold: null } : h);
      }
    }
  }
  if (before) {
    const priceBefore = prices.get(priorQuarter(p));
    for (const [cik, book] of before) {
      const parts = book.positions.size <= CONCENTRATED.maxPositions ? new Map() : null;
      const r = holdingsReturn(book, built.books.get(cik), priceBefore, built.price, parts);
      if (r != null) { remember(quarterReturns, cik, p, r); if (parts) remember(quarterContributions, cik, p, parts); }
    }
    const moves = new Map();
    for (const book of before.values()) for (const [i, held] of book.positions) {
      const a = priceBefore.get(i), b = built.price.get(i);
      if (!a || !b || b / a < 0.3 || b / a > 3.5 || !isStock(securities[i])) continue;
      const m = moves.get(i);
      if (m) m.size += held.value; else moves.set(i, { move: b / a - 1, size: held.value });
    }
    stockMoves.set(p, moves);
    if (priceBefore.has(SPY) && built.price.has(SPY)) benchmark.set(p, built.price.get(SPY) / priceBefore.get(SPY) - 1);
  }
  if (periods.indexOf(p) < 4) { // history: the four newest quarters
    for (const [cik, book] of built.books) {
      const prev = before?.get(cik), pairs = pairPositions(book, prev, securities), kept = new Set(pairs.values());
      book.concentrated = isConcentrated(book);
      remember(fundHistory, cik, p, { value: book.total, positions: book.positions.size, opened: prev ? book.positions.size - pairs.size : null, sold: prev ? [...prev.positions.keys()].filter(j => !kept.has(j)).length : null });
      // Counted per page (pageKey), so a filer holding two CUSIPs of one ticker is one holder.
      const counted = new Set();
      for (const [i, held] of book.positions) {
        if (!hasPage(securities[i])) continue;
        const key = pageKey(i);
        let h = stockHistory.get(key)?.get(p);
        if (!h) remember(stockHistory, key, p, h = { holders: 0, concentrated: 0, value: 0 });
        h.value += held.value;
        if (counted.has(key)) continue;
        counted.add(key);
        h.holders++; if (book.concentrated) h.concentrated++;
      }
    }
  }
  // The pages need the newest three quarters (a filer not in yet is compared with the quarter before it).
  const done = periods[periods.indexOf(p) + 1];
  if (periods.indexOf(done) >= 3) { books.delete(done); prices.delete(done); }
}
rows.clear();

/** One fund's latest report against its report a quarter before: holdings with changes, and sold-out rows. */
function compareBooks(cik, p) {
  const book = books.get(p).get(cik), prev = books.get(priorQuarter(p))?.get(cik) ?? null, hasPrior = !!prev;
  const pairs = pairPositions(book, prev, securities), paired = new Set(pairs.values());
  const holdings = [];
  for (const [i, held] of book.positions) {
    const j = pairs.get(i), was = j === undefined ? null : prev.positions.get(j);
    const beforeShares = was ? was.shares * (splitsOf(p).get(`${j}>${i}`) ?? 1) : 0;
    holdings.push({ i, shares: held.shares, value: held.value, weight: book.total ? held.value / book.total : 0, change: changeOf(held.shares, beforeShares, hasPrior), changePct: beforeShares ? held.shares / beforeShares - 1 : null });
  }
  holdings.sort((a, b) => b.value - a.value);
  const sold = [];
  if (prev) for (const [i, was] of prev.positions) if (!paired.has(i)) sold.push({ i, shares: was.shares, value: was.value, weight: prev.total ? was.value / prev.total : 0 });
  sold.sort((a, b) => b.value - a.value);
  return { book, prev, pairs, holdings, sold, hasPrior };
}
/**
 * The positions behind a fund's last four quarters of return, largest first: [{ i, share }], where share is in
 * points of the twelve-month return. A quarter's contributions are scaled by the fund's growth before it, so
 * the shares add up to the twelve-month return.
 */
function contributorsOf(cik) {
  const total = new Map();
  let growth = 1;
  for (const q of periods.slice(0, 4).reverse()) {
    for (const [i, [weight, move]] of quarterContributions.get(cik)?.get(q) ?? []) total.set(i, (total.get(i) ?? 0) + growth * weight * move);
    growth *= 1 + (quarterReturns.get(cik)?.get(q) ?? 0);
  }
  const seen = firstSeen.get(cik), now = prices.get(period);
  return [...total].map(([i, share]) => ({ i, share, first: seen?.get(i) ?? null, price: now.get(i) ?? null })).sort((a, b) => b.share - a.share);
}
const splitCache = new Map();
function splitsOf(p) {
  if (!splitCache.has(p)) {
    const now = books.get(p), before = books.get(priorQuarter(p)) ?? new Map();
    const pairsByCik = new Map([...now].map(([cik, book]) => [cik, pairPositions(book, before.get(cik), securities)]));
    splitCache.set(p, detectSplits(now, before, pairsByCik, prices.get(p), prices.get(priorQuarter(p)) ?? new Map()));
  }
  return splitCache.get(p);
}
log(`${securities.length} securities, ${splitsOf(period).size} splits`);

// 4. Funds: each filer's latest report. While a quarter is still being filed, a filer that has not filed
// it yet shows its report for the quarter before.
const readable = new Map(Object.entries(readJson(path.join(root, '..', 'data', 'fund-slugs.json'), {})));
const funds = [];
const securityOf = new Map(securities.map((s, i) => [s.cusip, i]));
/** A report's options, one line per underlying and kind, largest first: [{ i, name, kind, shares, value, lines }]. */
function optionsOf(book) {
  const merged = new Map();
  for (const accession of book.report.accessions) for (const o of optionRows.get(accession) ?? []) {
    const key = `${o.cusip}|${o.kind}`, line = merged.get(key);
    if (line) { line.shares += o.shares; line.value += o.value; line.lines++; }
    else merged.set(key, { i: securityOf.get(o.cusip) ?? null, name: titleCase(o.name), kind: o.kind, shares: o.shares, value: o.value, lines: 1 });
  }
  const scale = book.unitFixed ? 1000 : 1;
  return [...merged.values()].map(o => ({ ...o, value: o.value * scale })).filter(o => o.value > 0 || o.shares > 0).sort((a, b) => b.value - a.value);
}
const latest = [...books.get(period).keys()].map(cik => [cik, period]);
if (partial) for (const cik of books.get(prior).keys()) if (!books.get(period).has(cik)) latest.push([cik, prior]);
for (const [cik, p] of latest) {
  const { book, prev, pairs, holdings, sold, hasPrior } = compareBooks(cik, p);
  const returns = periods.slice(0, 4).map(q => quarterReturns.get(cik)?.get(q) ?? null);
  const yearReturn = returns.every(r => r != null) ? returns.reduce((n, r) => n * (1 + r), 1) - 1 : null;
  funds.push({ cik, period: p, current: p === period, returns, yearReturn, contributors: yearReturn == null ? [] : contributorsOf(cik), pairs, predecessor: successorOf.get(`${p}|${cik}`) ?? null, name: titleCase(book.report.name), city: placeText(book.report.city), report: book.report, total: book.total, priorTotal: prev?.total ?? null, unitFixed: book.unitFixed, holdings, sold, options: optionsOf(book), concentrated: isConcentrated(book), hasPrior, history: periods.slice(0, 4).map((q, n) => [q, fundHistory.get(cik)?.get(q) ? { ...fundHistory.get(cik).get(q), ret: returns[n] } : null]) });
}
// Addresses: a reviewed filer keeps its readable id; others go by the filing's own name (so an address doesn't
// move when display names change), with the CIK when names collide.
const bySlug = new Map();
for (const fund of funds) { fund.slug = readable.get(fund.cik) ?? (fundSlug(fund.report.name) || `cik-${fund.cik}`); bySlug.set(fund.slug, (bySlug.get(fund.slug) ?? 0) + 1); }
for (const fund of funds) if (bySlug.get(fund.slug) > 1 && !readable.has(fund.cik)) fund.slug = `${fund.slug}-${Number(fund.cik)}`;
funds.sort((a, b) => b.total - a.total);
const current = funds.filter(f => f.current);
log(`${funds.length} funds (${current.length} filed ${period}), ${current.filter(f => f.concentrated).length} concentrated`);

// 5. Stocks. Lists of what funds did this quarter read only the filers that filed it; a stock's holders
// are every filer's latest report.
// Counts a quarter apart among filers that filed both, following reissued CUSIPs (before idx → now idx).
const nowCount = new Map(), priorBoth = new Map(), priorAll = new Map(), votes = new Map();
for (const book of books.get(prior).values()) for (const j of book.positions.keys()) priorAll.set(j, (priorAll.get(j) ?? 0) + 1);
for (const fund of current) {
  for (const h of fund.holdings) nowCount.set(h.i, (nowCount.get(h.i) ?? 0) + 1);
  const prev = books.get(prior).get(fund.cik);
  if (prev) for (const j of prev.positions.keys()) priorBoth.set(j, (priorBoth.get(j) ?? 0) + 1);
  for (const [i, j] of fund.pairs) if (i !== j) votes.set(`${j}>${i}`, (votes.get(`${j}>${i}`) ?? 0) + 1);
}
const successor = new Map(), best = new Map();
for (const [key, n] of votes) { const [j, i] = key.split('>').map(Number); if (n > (best.get(j) ?? 0)) { best.set(j, n); successor.set(j, i); } }
const holdersAfter = j => (nowCount.get(j) ?? 0) + (successor.has(j) ? nowCount.get(successor.get(j)) ?? 0 : 0);
// A security most of whose holders are gone a quarter later was merged away or delisted, not sold.
const gone = j => holdersAfter(j) < 0.25 * (priorBoth.get(j) ?? 0);
for (const fund of funds) for (const s of fund.sold) s.gone = fund.current ? gone(s.i) : false;

const stocks = new Map(); // idx → stock
const stockFor = i => {
  let stock = stocks.get(i);
  if (!stock) stocks.set(i, stock = { i, security: securities[i], etf: isEtf(securities[i]), holders: [], value: 0, concentratedHolders: 0, opened: 0, soldOut: 0, bigBets: 0, priorHolders: priorAll.get(i) ?? 0 });
  return stock;
};
for (const fund of funds) {
  for (const h of fund.holdings) {
    if (!hasPage(securities[h.i])) continue;
    const stock = stockFor(h.i);
    stock.holders.push({ fund, ...h });
    stock.value += h.value;
    if (!fund.concentrated) continue;
    stock.concentratedHolders++;
    if (fund.current && h.change === 'new') { stock.opened++; if (h.weight >= BIG_BET) stock.bigBets++; }
  }
  if (fund.concentrated && fund.current) for (const s of fund.sold) if (hasPage(securities[s.i]) && !s.gone) stockFor(s.i).soldOut++;
}
for (const [j, i] of successor) if (stocks.has(i)) stocks.get(i).priorHolders += priorAll.get(j) ?? 0;
// New to 13F filings this quarter (an IPO or a spin-off): no filer held it a quarter before, so it is not
// in the opened lists, where every holder would count as opening it.
for (const stock of stocks.values()) {
  stock.holders.sort((a, b) => b.value - a.value);
  stock.firstQuarter = stock.priorHolders === 0;
  stock.history = periods.slice(0, 4).map(q => [q, stockHistory.get(pageKey(stock.i))?.get(q) ?? null]);
}
// One page per ticker: the share class most funds hold.
const byTicker = new Map();
for (const stock of stocks.values()) {
  const t = stock.security.ticker && `${stock.etf ? 'etf' : 'stock'}:${stock.security.ticker}`;
  if (!t) continue;
  const other = byTicker.get(t);
  if (!other || stock.holders.length > other.holders.length) byTicker.set(t, stock);
}
// Filers still reporting a ticker's other CUSIP (the one before a reorganization, or the ADR beside the
// ordinary shares) are listed on its page too, once per filer.
for (const stock of stocks.values()) {
  const main = stock.security.ticker ? byTicker.get(`${stock.etf ? 'etf' : 'stock'}:${stock.security.ticker}`) : null;
  if (!main || main === stock) continue;
  const mine = new Map(main.holders.map(h => [h.fund, h]));
  for (const h of stock.holders) {
    const same = mine.get(h.fund);
    if (same) { same.shares += h.shares; same.value += h.value; same.weight += h.weight; continue; }
    main.holders.push(h); mine.set(h.fund, h);
    if (h.fund.concentrated) main.concentratedHolders++;
  }
  main.value += stock.value; main.opened += stock.opened; main.bigBets += stock.bigBets; main.soldOut += stock.soldOut;
  main.holders.sort((a, b) => b.value - a.value);
}
for (const stock of byTicker.values()) stock.slug = stock.security.ticker.toLowerCase();

// 5. Sectors, from each issuer's SEC industry code
const tickers = await fetchTickers();
const sicFile = path.join(root, '..', 'data', 'cache', 'sic.json');
const sic = readJson(sicFile, {});
const sectorCiks = [];
for (const stock of byTicker.values()) {
  stock.issuer = tickers.get(stock.security.ticker) ?? null;
  // TradingView's delayed quote and chart, for Nasdaq and NYSE listings.
  const exchange = { Nasdaq: 'NASDAQ', NYSE: 'NYSE' }[stock.issuer?.exchange];
  stock.tv = exchange ? `${exchange}:${stock.security.ticker.replace('-', '.')}` : null;
  if (!stock.etf && stock.issuer && (stock.concentratedHolders > 0 || stock.holders.length >= 20)) sectorCiks.push(stock.issuer.cik);
}
const fetched = await fillSic(sectorCiks, sic);
if (fetched) { log(`SIC codes: fetched ${fetched}`); writeFileSync(sicFile, JSON.stringify(sortKeys(sic)) + '\n'); }
for (const stock of stocks.values()) stock.sector = stock.etf ? null : stockSector({ ticker: stock.security.ticker, sic: stock.issuer ? sic[stock.issuer.cik] : null });

// Sector shares of the concentrated funds' stock money, now and a quarter before (same funds).
const sectors = SECTORS.map(s => ({ ...s, now: 0, before: 0, opened: 0, soldOut: 0, stocks: [] }));
const sectorOf = new Map(sectors.map(s => [s.key, s]));
const sectorOfIdx = i => sectorOf.get(stocks.get(i)?.sector ?? 'other');
for (const fund of current) {
  if (!fund.concentrated || !fund.hasPrior) continue;
  for (const h of fund.holdings) if (isStock(securities[h.i])) { const s = sectorOfIdx(h.i); s.now += h.value; if (h.change === 'new') s.opened++; }
  for (const [i, was] of books.get(prior).get(fund.cik).positions) if (isStock(securities[i])) sectorOfIdx(i).before += was.value;
  for (const s of fund.sold) if (isStock(securities[s.i]) && !s.gone) sectorOfIdx(s.i).soldOut++;
}
for (const stock of byTicker.values()) if (stock.concentratedHolders && !stock.etf) sectorOf.get(stock.sector).stocks.push(stock);
for (const s of sectors) s.stocks.sort((a, b) => b.concentratedHolders - a.concentratedHolders || b.value - a.value);

// Skill: each fund's quarterly return over stocks of the same sector and size, averaged and shrunk for luck.
const marks = stockBenchmarks(stockMoves, i => stocks.get(i)?.sector ?? 'other');
const skills = new Map();
for (const fund of funds) {
  const parts = quarterContributions.get(fund.cik);
  if (parts) { const skill = fundSkill(parts, marks, periods.slice(0, SKILL.quarters)); if (skill) skills.set(fund.cik, skill); }
}
const pool = funds.filter(f => f.concentrated && skills.has(f.cik)).map(f => skills.get(f.cik));
const luck = shrinkSkill(pool);
for (const fund of funds) fund.skill = skills.get(fund.cik) ?? null;
log(`skill: ${pool.length} concentrated funds measured, ${luck.significant} beat their benchmark at t ≥ 2`);

// Filings beyond the 13F for the popular funds: their 13D/13G filings of the last two years, grouped by company,
// from the 13F filer's CIK and any other CIK its manager files them under. A stake is the company's latest filing,
// with every filing on it as its history; Leopold's page also gets its funds' Form D raises.
const STAKE_FILERS = { 'situational-awareness': [], 'thiel-macro': [], 'pershing-square': ['0001336528'], 'berkshire-hathaway': [], 'duquesne-family-office': [], 'appaloosa': [] };
const stakesSince = new Date(Date.now() - 730 * 864e5).toISOString().slice(0, 10);
const newestFirst = (a, b) => b.asOf.localeCompare(a.asOf) || b.filed.localeCompare(a.filed);
for (const fund of funds) {
  if (!(fund.slug in STAKE_FILERS)) continue;
  try {
    const byCompany = new Map(), seen = new Set();
    for (const cik of [fund.cik, ...STAKE_FILERS[fund.slug]]) for (const s of await stakeFilings(cik, stakesSince)) {
      if (/^0+$/.test(s.cusip) || seen.has(s.accession)) continue; // an unlisted vehicle of the manager's own, or a filing already read under another CIK
      seen.add(s.accession);
      const i = securityOf.get(s.cusip) ?? null, price = i == null ? null : prices.get(period)?.get(i);
      // A cost or a trade price far from the share's price was read wrong, or is for something other than these
      // shares. A cost needs one such check to pass: against the 13F price or against the filing's own trades.
      const near = (a, b) => a > b / 8 && a < b * 8, each = s.cost && s.cost.dollars / s.cost.shares;
      if (s.trades && price && !s.trades.rows.every(t => near(t.price, price))) s.trades = null;
      const traded = s.trades?.rows.map(t => t.price).sort((a, b) => a - b)[s.trades.rows.length >> 1];
      if (s.cost && !((price || traded) && (!price || near(each, price)) && (!traded || near(each, traded)))) s.cost = null;
      const key = s.cusip || s.company; // one row per share class
      byCompany.set(key, [...(byCompany.get(key) ?? []), { ...s, i }]);
    }
    for (const filings of byCompany.values()) {
      filings.sort(newestFirst);
      // An amendment's cost should move by what its listed trades cost. When it doesn't, the cost and the share
      // count are for different days or the trades overlap an earlier filing's, so the cost per share can't be trusted.
      for (const f of filings) f.stated = f.cost;
      filings.forEach((f, n) => {
        const before = filings.slice(n + 1).find(o => /13D/.test(o.form));
        if (!f.cost || !f.trades || !before?.stated) return;
        const net = f.trades.rows.reduce((sum, t) => sum + t.shares * t.price, 0), moved = f.stated.dollars - before.stated.dollars;
        if (Math.abs(moved - net) > 0.05 * Math.max(Math.abs(net), Math.abs(moved))) f.cost = null;
      });
    }
    fund.stakes = [...byCompany.values()].map(filings => ({ ...filings[0], history: filings })).sort(newestFirst);
    log(`${fund.slug}: ${fund.stakes.length} 13D/13G stakes, ${fund.stakes.flatMap(s => s.history).filter(f => f.cost).length} with a stated cost, ${fund.stakes.flatMap(s => s.history).filter(f => f.trades).length} with trades`);
  } catch (error) { log(`${fund.slug} 13D/13G skipped:`, error.message); }
}
let leopold = null;
try { leopold = { raised: await capitalRaised(['0002038540', '0002048430']) }; } catch (error) { log('Leopold Form D skipped:', error.message); }

// 6. Pages
rmSync(args.out, { recursive: true, force: true });
mkdirSync(args.out, { recursive: true });
const summary = renderSite({ out: args.out, period, prior, partial, priorFilers: reportsOf(prior).size, funds, stocks: [...byTicker.values()].filter(s => !s.etf), etfs: [...byTicker.values()].filter(s => s.etf && (s.holders.length >= ETF_PAGE_FILERS || s.concentratedHolders > 0)), sectors, securities, builtAt: new Date().toISOString(), dataSets: sets.map(s => s.file), benchmark: periods.slice(0, 4).map(q => benchmark.get(q) ?? null), firstPeriod: periods.at(-1), luck, leopold });
log(`wrote ${summary.pages} pages, ${(summary.bytes / 2 ** 20).toFixed(0)} MB, to ${args.out}`);

// --- helpers
async function fetchFigi(cusips, cache) {
  const key = process.env.OPENFIGI_API_KEY ?? '', size = key ? 100 : 10, gap = key ? 300 : 2600;
  for (let k = 0; k < cusips.length; k += size) {
    const batch = cusips.slice(k, k + size);
    let response;
    for (let attempt = 0; attempt < 6; attempt++) {
      // OpenFIGI being unreachable leaves the new CUSIPs unlabeled for a day rather than failing the build.
      response = await fetch('https://api.openfigi.com/v3/mapping', { method: 'POST', headers: { 'content-type': 'application/json', ...(key ? { 'X-OPENFIGI-APIKEY': key } : {}) }, body: JSON.stringify(batch.map(idValue => ({ idType: 'ID_CUSIP', idValue }))) }).catch(error => ({ ok: false, status: error.cause?.code ?? error.message }));
      if (response.status !== 429 && typeof response.status === 'number' && response.status < 500) break;
      await new Promise(r => setTimeout(r, 10000 * (attempt + 1)));
    }
    if (!response.ok) { log(`OpenFIGI stopped: ${response.status}`); return; }
    const results = await response.json().catch(() => null);
    if (!Array.isArray(results)) { log('OpenFIGI stopped: unreadable response'); return; }
    batch.forEach((cusip, j) => {
      const entry = selectReferenceEntry(results[j]?.data ?? []) ?? { ticker: null, name: null, kind: null };
      // A lookup that still has no ticker is dated, so it is asked again a week later rather than every run.
      cache[cusip] = entry.ticker ? entry : { ...entry, checked: today };
    });
    await new Promise(r => setTimeout(r, gap));
  }
}
function fundSlug(name) {
  return String(name ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/&/g, ' and ').replace(/['’]/g, '').replace(/(?<=[a-z])\.(?=[a-z])/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}
function sortKeys(object) { return Object.fromEntries(Object.keys(object).sort().map(k => [k, object[k]])); }
