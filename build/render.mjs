// The site's HTML: plain template strings over site/site.css, with no framework.
import { copyFileSync, cpSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { quarterLabel, priorQuarter } from './model.mjs';
import { SKILL } from './skill.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
// The site's address, always HTTPS.
const SITE = (process.env.SITE_URL || 'https://heavynumbers.com').replace(/\/$/, '').replace(/^http:\/\//, 'https://');
// The site's path under its host: '' on its own domain, '/heavy-numbers' on <user>.github.io before one is set.
const BASE = (process.env.BASE_PATH || '').replace(/\/$/, '');
/** Root-relative links and assets in a page, moved under BASE. Canonical URLs already carry it through SITE. */
const based = html => BASE ? html.replace(/(href|src|content)="\/(?!\/)/g, `$1="${BASE}/`).replace(/url=\/(?!\/)/g, `url=${BASE}/`) : html;
// The chart's colors: site.css's --ink, --text-primary, --text-body, --text-tertiary and --data-1.
const COLORS = { ink: [17, 17, 17], textPrimary: [17, 17, 17], textBody: [42, 41, 38], textTertiary: [102, 99, 93], data1: [17, 17, 17] };
const rgba = (token, alpha = 1) => `rgba(${COLORS[token].join(', ')}, ${alpha})`;
const RANK_ROWS = 200, SKILL_ROWS = 100, BROAD_ROWS = 100, BROAD = { minPositions: 10, maxShare: 0.5 }, FUND_ROWS = 150, GROUP_ROWS = 10, STOCK_ROWS = 200, SOLD_ROWS = 50, INDEX_ROWS = 500, SECTOR_ROWS = 50;

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const money = v => {
  const a = Math.abs(v);
  const [d, s] = a >= 1e12 ? [1e12, 'T'] : a >= 1e9 ? [1e9, 'B'] : a >= 1e6 ? [1e6, 'M'] : a >= 1e3 ? [1e3, 'K'] : [1, ''];
  const n = v / d;
  return `$${n.toFixed(d === 1 ? 0 : Math.abs(n) >= 100 ? 0 : 1)}${s}`;
};
const int = v => Math.round(v).toLocaleString('en-US');
const pct = (v, digits = 1) => `${(100 * v).toFixed(digits)}%`;
const signed = (v, digits = 1) => `${v >= 0 ? '+' : '−'}${Math.abs(100 * v).toFixed(digits)}`;
/** A signed change in green or red (site.css adds ▲ or ▼), plain when it rounds to zero. */
// A change that is not a gain or loss, such as reported value (which moves with buying, selling and outflows) or a
// sector's share of the money: signed, in plain text, without the green and red kept for returns.
const shift = (v, digits = 1, unit = '%') => `<span class="hn-change">${signed(v, digits)}${unit}</span>`;
const tone = (v, digits = 1, unit = '%') => { const z = Number((100 * v).toFixed(digits)) === 0; return `<span class="${z ? 'hn-flat' : v > 0 ? 'hn-up' : 'hn-down'}">${signed(v, digits)}${unit}</span>`; };
const date = iso => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const shortDate = iso => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const secFiling = report => `https://www.sec.gov/Archives/edgar/data/${Number(report.cik)}/${report.base.accession.replace(/-/g, '')}/`;

const CHANGE = { new: ['New', 'hf-new'], added: ['Added', 'hf-increased'], cut: ['Cut', 'hf-reduced'], sold: ['Sold out', 'hf-exited'], same: ['Held', 'hf-muted'] };
/** A change's place when sorting: new, then added (most first), held, cut (least first), then no comparison. */
function changeRank(h) {
  const p = Number.isFinite(h.changePct) ? h.changePct : 0;
  return { new: 3, added: 2 + Math.max(0, p) / (1 + Math.max(0, p)), same: 1, cut: Math.max(0, 1 + p) * 0.99 }[h.change] ?? -1;
}
function change(h) {
  if (!h.change) return '<span class="hf-muted">—</span>';
  const [label, cls] = CHANGE[h.change];
  const amount = (h.change === 'added' || h.change === 'cut') && h.changePct != null && Number.isFinite(h.changePct) ? ` ${signed(h.changePct, 0)}%` : '';
  return `<span class="hf-badge ${cls}">${label}${amount}</span>`;
}

export function renderSite({ out, period, prior, partial, priorFilers, funds, stocks, etfs = [], sectors, securities, builtAt, dataSets, benchmark = [], firstPeriod = null, luck = null, leopold = null }) {
  let pages = 0, bytes = 0;
  const write = (rel, html) => {
    const file = path.join(out, rel);
    mkdirSync(path.dirname(file), { recursive: true });
    if (rel.endsWith('.html')) html = based(html);
    writeFileSync(file, html);
    pages += rel.endsWith('.html') ? 1 : 0;
    bytes += Buffer.byteLength(html);
  };
  const Q = quarterLabel(period), P = quarterLabel(prior), SHOWN = Q;
  const fundHref = f => `/funds/${f.slug}/`;
  const stockOf = new Map([...stocks, ...etfs].map(s => [s.i, s]));
  const pageHref = s => `/${s.etf ? 'etfs' : 'stocks'}/${s.slug}/`;
  const tv = s => s?.tv ? ` data-tv="${esc(s.tv)}"` : '';
  const stockCell = (i, sub = true) => {
    const s = securities[i], page = stockOf.get(i);
    const tag = s.ticker ? `<span class="hf-ticker">${esc(s.ticker)}</span>` : '';
    const name = page ? `<a class="hf-name" href="${pageHref(page)}">${esc(s.label)}</a>` : `<span class="hf-name">${esc(s.label)}</span>`;
    return `${tag}${name}${sub ? `<span class="hf-subtext">${esc(s.title || s.kind || '')}</span>` : ''}`;
  };
  /** A stock as "TICKER (Name)", linked to its page when it has one, for use inside sentences. */
  const label = i => { const s = stockOf.get(i), x = securities[i]; const text = x?.ticker ? `${x.ticker} (${x.label})` : x?.label ?? ''; return s ? `<a class="hf-inline-link" href="${pageHref(s)}">${esc(text)}</a>` : esc(text); };
  const stockLink = s => `<span class="hf-ticker">${esc(s.security.ticker)}</span><a class="hf-name" href="${pageHref(s)}">${esc(s.security.label)}</a>`;
  const sectorName = new Map(sectors.map(s => [s.key, s.name]));
  const holdingRow = (h, n) => `<tr${tv(stockOf.get(h.i))}${n == null ? '' : ` data-n="${n}"`}><th scope="row">${stockCell(h.i, n == null)}</th><td class="hf-numeric">${pct(h.weight)}</td><td class="hf-numeric">${money(h.value)}</td><td class="hf-numeric hf-optional">${int(h.shares)}</td><td data-v="${changeRank(h).toFixed(4)}">${change(h)}</td></tr>`;
  /** A holding's group on a fund page: its stock's sector, funds and ETFs together, else Other. */
  const groupOf = h => {
    const s = stockOf.get(h.i);
    if (s?.sector && s.sector !== 'other') return [s.sector, sectorName.get(s.sector)];
    return ['etp', 'fund'].includes(securities[h.i].kind) ? ['funds', 'Funds & ETFs'] : ['other', 'Other'];
  };
  /** A fund's holdings by sector (largest sector first, each folded under a summary row), or largest first. */
  const holdingsSection = (f, P) => {
    const columns = [['Stock'], ['% of fund', 1], ['Value', 1], ['Shares', 1, 1], [`Since ${P}`]];
    const shown = f.holdings.slice(0, FUND_ROWS);
    const groups = new Map();
    for (const h of f.holdings) {
      const [key, name] = groupOf(h);
      if (!groups.has(key)) groups.set(key, { key, name, weight: 0, count: 0, opened: 0, rows: [] });
      const g = groups.get(key);
      g.weight += h.weight; g.count++;
      if (h.change === 'new') g.opened++;
    }
    // Each sector lists the fund's FUND_ROWS largest holdings in it, and at least its GROUP_ROWS largest.
    f.holdings.forEach((h, n) => { const g = groups.get(groupOf(h)[0]); if (n < FUND_ROWS || g.rows.length < GROUP_ROWS) g.rows.push(h); });
    const rank = new Map(f.holdings.map((h, n) => [h, n]));
    const note = `Share positions at ${date(f.period)}`;
    if (groups.size < 2) return section('Holdings', note, table(columns, shown.map(h => holdingRow(h)), 25), 'holdings');
    const sorted = [...groups.values()].sort((a, b) => (a.key === 'other') - (b.key === 'other') || b.weight - a.weight);
    const most = Math.max(...sorted.map(g => g.weight));
    const strip = `<div class="hn-strip" aria-hidden="true">${sorted.map((g, n) => `<a href="#in-${g.key}" tabindex="-1" style="flex:${g.weight.toFixed(4)}" class="hn-seg${n % 2}" title="${esc(g.name)} ${pct(g.weight)}"></a>`).join('')}</div>`;
    const tickers = g => g.rows.slice(0, 3).map(h => securities[h.i].ticker).filter(Boolean).map(t => `<span class="hf-ticker">${esc(t)}</span>`).join('');
    const bySector = sorted.map((g, n) => `<details class="hn-group" id="in-${g.key}"${n === 0 ? ' open' : ''}><summary>
      <span class="hn-gname">${esc(g.name)}</span>
      <span class="hn-gpct"><span class="hn-bar" style="width:${Math.max(2, Math.round(80 * g.weight / most))}px"></span>${pct(g.weight)}</span>
      <span class="hn-gcount">${int(g.count)} ${g.count === 1 ? 'position' : 'positions'}${g.opened && f.hasPrior ? ` · ${int(g.opened)} new` : ''}</span>
      <span class="hn-gtop">${tickers(g)}</span></summary>
      ${g.rows.length ? table(columns, g.rows.map(h => holdingRow(h, rank.get(h))), 10) : ''}${g.count > g.rows.length ? `<p class="hn-gmore">${int(g.count - g.rows.length)} smaller ${g.count - g.rows.length === 1 ? 'position' : 'positions'} not shown.</p>` : ''}</details>`).join('');
    // holdings.js builds the largest-first table from these rows, so the page carries each row once.
    return `<section id="holdings" class="hn-views" data-rows="${FUND_ROWS}"><div class="hf-tabletop"><h2>Holdings</h2><div class="hn-switch" hidden><button type="button" aria-pressed="true" data-view="sector">By sector</button><button type="button" aria-pressed="false" data-view="size">Largest first</button></div></div>
      <div class="hn-bysector">${strip}${bySector}</div><div class="hn-flat" hidden></div></section>`;
  };
  /** What drove a fund's twelve-month return: its five biggest contributors and its three biggest drags. */
  // When a fund first reported a stock, at the 13F price that quarter, and the price now. The data's first
  // quarter can only say "by then".
  const oldest = firstPeriod;
  const price = v => v == null ? '—' : `$${v >= 100 ? int(v) : v.toFixed(2)}`;
  const entry = c => !c.first ? '' : `${c.first.period === oldest ? `Held by ${quarterLabel(oldest)}` : `First reported ${quarterLabel(c.first.period)}`} at ${price(c.first.price)}${c.price != null ? `, ${price(c.price)} at ${quarterLabel(period)}` : ''}`;
  const contributorsSection = f => {
    if (f.yearReturn == null || !f.contributors.length) return '';
    const up = f.contributors.slice(0, 5).filter(c => c.share > 0), down = f.contributors.slice(-3).filter(c => c.share < 0).reverse();
    const weight = new Map(f.holdings.map(h => [h.i, h.weight]));
    const row = c => `<tr${tv(stockOf.get(c.i))}><th scope="row">${stockCell(c.i, false)}</th><td class="hf-numeric">${tone(c.share, 1, ' pts')}</td><td class="hf-numeric">${weight.has(c.i) ? pct(weight.get(c.i)) : '<span class="hf-muted">Not held now</span>'}</td><td class="hf-muted hf-optional">${esc(entry(c))}</td></tr>`;
    return section('What drove the last 12 months', `${signed(f.yearReturn)}% from holdings, in points each stock added or took away`, table([['Stock'], ['Points of the return', 1], ['% of fund now', 1], ['Bought', 0, 1]], [...up, ...down].map(row)), 'drivers');
  };
  const cur = funds.filter(f => f.current);
  const filed = cur.map(f => f.report.filedAt).sort();
  const concentrated = cur.filter(f => f.concentrated);
  const soFar = partial ? ' so far' : '';
  const concentratedWithPrior = concentrated.filter(f => f.hasPrior);

  // Discover
  const top = (key, n) => stocks.filter(s => s[key] > 0 && !s.firstQuarter).sort((a, b) => b[key] - a[key] || b.concentratedHolders - a.concentratedHolders || b.value - a.value).slice(0, n);
  const listTable = (rows, first, cells) => table([['Stock'], [first, 1], ['Value held by all filers', 1, 1], ['Sector', 0, 1]],
    rows.map(s => `<tr${tv(s)}><th scope="row">${stockLink(s)}</th>${cells(s)}<td class="hf-numeric hf-optional">${money(s.value)}</td><td class="hf-optional"><a class="hf-muted" href="/sectors/${s.sector}/">${esc(sectorName.get(s.sector))}</a></td></tr>`), 10);
  // Popular funds: the managers people come to check on, each with its latest 13F at a glance.
  const fundBySlug = new Map(funds.map(f => [f.slug, f]));
  const popular = POPULAR.map(([slug, who]) => [fundBySlug.get(slug), who]).filter(([f]) => f).map(([f, who], n) => {
    const top = f.holdings[0], x = top && securities[top.i];
    const href = f.slug === 'situational-awareness' ? '/leopold/' : fundHref(f);
    const initials = who.split(/\s+/).map(w => w[0]).slice(0, 2).join('');
    return `<a class="hf-fundcard" href="${href}" style="--hue:${HUES[n % HUES.length]}"><div class="hf-cardtop"><span><span class="hn-avatar" aria-hidden="true">${esc(initials)}</span>${esc(who)}</span><span>${esc(quarterLabel(f.period))}</span></div><h2>${esc(f.name)}</h2>
      <div class="hf-cardvalue">${money(f.total)}<span>${int(f.holdings.length)} ${f.holdings.length === 1 ? 'position' : 'positions'}${f.options.length ? ` · ${money(f.options.reduce((n, o) => n + o.value, 0))} in options` : ''}</span></div>
      <div class="hf-cardbottom"><span>Largest</span><strong>${x ? esc(x.ticker || x.label) : '—'}</strong><span>${top ? pct(top.weight) : ''}</span></div>${top ? `<div class="hn-cardbar" aria-hidden="true"><i style="width:${Math.min(100, 100 * top.weight).toFixed(1)}%"></i></div>` : ''}</a>`;
  });
  const opens = concentratedWithPrior.reduce((n, f) => n + f.holdings.filter(h => h.change === 'new').length, 0);
  const sectorRows = sectors.filter(s => s.key !== 'other' || s.now).map(s => {
    const totalNow = sectors.reduce((n, x) => n + x.now, 0), totalBefore = sectors.reduce((n, x) => n + x.before, 0);
    return { ...s, share: totalNow ? s.now / totalNow : 0, was: totalBefore ? s.before / totalBefore : 0 };
  }).sort((a, b) => b.share - a.share);
  const sectorTable = table([['Sector'], ['Share of their stock money', 1], [`Change since ${P}`, 1], ['Positions opened', 1], ['Sold out', 1, 1]],
    sectorRows.map(s => `<tr><th scope="row"><a class="hf-name" href="/sectors/${s.key}/">${esc(s.name)}</a></th><td class="hf-numeric">${pct(s.share)}</td><td class="hf-numeric">${shift(s.share - s.was, 1, ' pts')}</td><td class="hf-numeric">${int(s.opened)}</td><td class="hf-numeric hf-optional">${int(s.soldOut)}</td></tr>`));
  write('index.html', layout({ title: `What concentrated funds bought in ${Q}`, path: '/', current: '/', description: `The stocks concentrated funds opened, made big bets on and sold out in ${Q}, from SEC 13F filings.`, body: `
    ${head(`13F filings · ${Q}${partial ? ' · still being filed' : ''}`, `What concentrated funds bought in ${Q}`, `${date(period)}`, partial ? `${int(cur.length)} of about ${int(priorFilers)} filers in so far, through ${date(filed.at(-1))}` : `${int(cur.length)} filers, filed through ${date(filed.at(-1))}`)}
    ${stats([[`Filers this quarter${soFar}`, int(cur.length)], ['Concentrated funds', int(concentrated.length)], ['Positions they opened', int(opens)]])}
    ${popular.length ? `<section id="popular"><div class="hf-tabletop"><h2>Popular funds</h2><span>Their latest 13F filings</span></div><div class="hf-featured">${popular.join('')}</div></section>` : ''}
    ${section('Most opened', `Stocks the most concentrated funds bought new in ${Q}`, listTable(top('opened', 25), 'Funds that opened it', s => `<td class="hf-numeric">${int(s.opened)}</td>`), 'opened')}
    ${section('Biggest new bets', `New positions worth 3% or more of the fund`, listTable(top('bigBets', 20), 'Funds betting 3%+', s => `<td class="hf-numeric">${int(s.bigBets)}</td>`), 'bets')}
    ${section('Most sold out', `Stocks the most concentrated funds left entirely, leaving out mergers and delistings`, listTable(top('soldOut', 20), 'Funds that sold out', s => `<td class="hf-numeric">${int(s.soldOut)}</td>`), 'sold')}
    ${partial ? `<p class="hf-caption">Funds have until 45 days after the quarter ends to file, so these lists cover the ${int(cur.length)} filers in so far and will fill in as the rest file. They update every day.</p>` : ''}
    <p class="hf-caption">These lists describe what funds did; they are not a signal to copy. When we tested lists like these against the S&amp;P 500 over 2024 to 2025, none beat a random stock the same funds held, and a fund's good year did not predict its next one.</p>` }));

  // Funds
  write('funds/index.html', layout({ title: 'Funds', path: '/funds/', current: '/funds/', description: `Every 13F filer's latest holdings, largest first.`, body: `
    ${head(`13F filers · ${Q}`, 'Funds', date(period), partial ? `${int(cur.length)} filers have filed ${Q} so far; the rest show ${P}. Search finds any of them.` : `${int(funds.length)} filers. Search finds any of them.`)}
    ${section(`The ${INDEX_ROWS} largest`, 'By reported value', table([['Fund'], ['Reported value', 1], ['Positions', 1], ['Filed', 1, 1]],
      funds.slice(0, INDEX_ROWS).map(f => `<tr><th scope="row"><a class="hf-name" href="${fundHref(f)}">${esc(f.name)}</a><span class="hf-subtext">${esc(f.city)}${f.concentrated ? ' · concentrated' : ''}${f.current ? '' : ` · ${quarterLabel(f.period)} report`}</span></th><td class="hf-numeric">${money(f.total)}</td><td class="hf-numeric">${int(f.holdings.length)}</td><td class="hf-numeric hf-optional">${date(f.report.filedAt)}</td></tr>`), 50))}` }));
  // A fund's options: 13F lists each at the value of the shares it covers, with no strike, expiry or cost.
  const optionsTotal = f => f.options.reduce((n, o) => n + o.value, 0);
  const optionsSection = f => {
    if (!f.options.length) return '';
    const calls = f.options.filter(o => o.kind === 'call'), puts = f.options.filter(o => o.kind === 'put');
    const sum = list => list.reduce((n, o) => n + o.value, 0);
    const parts = [calls.length && `${money(sum(calls))} under calls`, puts.length && `${money(sum(puts))} under puts`].filter(Boolean).join(' · ');
    // What an option line most likely is, from whether the fund also holds the shares. 13F shows long options only.
    const held = new Map(f.holdings.map(h => [h.i, h.value]));
    const reads = o => {
      const shares = o.i == null ? 0 : held.get(o.i) ?? 0;
      const [label, why] = o.kind === 'call'
        ? (shares ? ['Bullish', `adds to ${money(shares)} of shares`] : ['Bullish', 'no shares held'])
        : (shares ? ['Likely a hedge', `holds ${money(shares)} of shares`] : ['Bearish', 'no shares held']);
      return `${label}<span class="hf-subtext">${why}</span>`;
    };
    return `<details class="hn-fold" open><summary><h2>Options <span>${int(f.options.length)}</span></h2><span>${parts}</span></summary>${table([['Underlying stock'], ['Type'], ['Value of shares covered', 1], ['Shares covered', 1, 1], ['Reads as']],
      f.options.map(o => `<tr${o.i == null ? '' : tv(stockOf.get(o.i))}><th scope="row">${o.i == null ? `<span class="hf-name">${esc(o.name)}</span>` : stockCell(o.i, false)}</th><td><span class="hf-badge hf-muted">${o.kind === 'call' ? 'Call' : 'Put'}</span></td><td class="hf-numeric">${money(o.value)}</td><td class="hf-numeric hf-optional">${int(o.shares)}</td><td>${reads(o)}</td></tr>`), 10)}
      <p class="hf-caption">A 13F values an option at the shares it covers, not at what it cost, and gives no strike price or expiry. “Reads as” is our guess from the filing alone, and the filing leaves out options a fund has sold. Options are not counted in the reported value, the changes or the returns on this page.</p></details>`;
  };
  for (const f of funds) {
    const opened = f.holdings.filter(h => h.change === 'new').length;
    const Q = quarterLabel(f.period), P = quarterLabel(priorQuarter(f.period)), period = f.period, prior = priorQuarter(f.period);
    const notes = [
      !f.current && `This filer has not filed its ${SHOWN} 13F yet. This is its ${Q} report.`,
      f.report.confidential && 'This filing says some holdings were left out under confidential treatment.',
      f.unitFixed && 'This filing reported values in thousands of dollars; they are shown here in dollars.',
      f.holdings.length > FUND_ROWS && `Showing the ${FUND_ROWS} largest of ${int(f.holdings.length)} positions. The full list is in the SEC filing.`,
      f.predecessor && `Changes since ${P} are measured against the holdings ${f.predecessor} reported, which this filer now reports.`,
      !f.hasPrior && `No ${P} report from this filer is in the data, so changes are not shown.`,
      f.options.length && `This filing also lists options on ${money(optionsTotal(f))} of stock, shown under Options and left out of the reported value.`,
    ].filter(Boolean);
    write(`funds/${f.slug}/index.html`, layout({ title: `${f.name} 13F holdings, ${Q}`, path: fundHref(f), current: '/funds/', crumb: f.name, description: `${f.name}: ${int(f.holdings.length)} positions worth ${money(f.total)} in its ${Q} 13F, with what it opened, added, cut and sold out.`, body: `
      <a class="hf-back" href="/funds/">← Funds</a>
      ${head(`Fund · CIK ${Number(f.cik)}${f.concentrated ? ' · concentrated' : ''}`, f.name, date(period), `Filed ${date(f.report.filedAt)} · <a class="hf-inline-link" href="${secFiling(f.report)}" rel="noreferrer">SEC filing ↗</a>`, 'hf-detailhead')}
      ${stats([[`Reported value, ${shortDate(f.period)}`, money(f.total) + (f.priorTotal ? ` <small>${shift(f.total / f.priorTotal - 1, 0)} vs ${quarterLabel(priorQuarter(f.period))}</small>` : '')], ['Positions', int(f.holdings.length)], ['Opened · sold out', f.hasPrior ? `${int(opened)} · ${int(f.sold.length)}` : '—'], ...(f.options.length ? [['Stock under options', money(optionsTotal(f))]] : [])])}
      ${holdingsSection(f, P)}
      ${optionsSection(f)}
      ${stakesSection(f, f.stakes, label)}
      ${f.sold.length ? `<details class="hn-fold"><summary><h2>Sold out <span>${int(f.sold.length)}</span></h2><span>Held at ${esc(date(prior))}, gone at ${esc(date(period))}</span></summary>${table([['Stock'], [`% of fund in ${P}`, 1], [`Value in ${P}`, 1]],
        f.sold.slice(0, SOLD_ROWS).map(s => `<tr${tv(stockOf.get(s.i))}><th scope="row">${stockCell(s.i)}${s.gone ? '<span class="hf-subtext">Merged away or delisted</span>' : ''}</th><td class="hf-numeric">${pct(s.weight)}</td><td class="hf-numeric">${money(s.value)}</td></tr>`), 10)}</details>` : ''}
      ${contributorsSection(f)}
      ${historySection(f.history, [['Reported value', h => money(h.value), h => h.value], ['Positions', h => int(h.positions)], ['Opened', h => h.opened == null ? '—' : int(h.opened)], ['Sold out', h => h.sold == null ? '—' : int(h.sold)], ['Return from holdings', h => h.ret == null ? '—' : tone(h.ret)]])}
      ${notes.map(n => `<p class="hf-caption">${esc(n)}</p>`).join('')}` }));
  }

  // Stocks
  const byHolders = [...stocks].sort((a, b) => b.holders.length - a.holders.length || b.value - a.value);
  write('stocks/index.html', layout({ title: 'Stocks', path: '/stocks/', current: '/stocks/', description: `The stocks most held by 13F filers, from their latest filings.`, body: `
    ${head(`13F holdings · ${Q}`, 'Stocks', date(period), `${int(stocks.length)} stocks. Search finds any of them.`)}
    ${section(`The ${INDEX_ROWS} most held`, 'By number of 13F filers', table([['Stock'], ['Filers', 1], ['Concentrated funds', 1], ['Value held', 1, 1], ['Sector', 0, 1]],
      byHolders.slice(0, INDEX_ROWS).map(s => `<tr${tv(s)}><th scope="row">${stockLink(s)}</th><td class="hf-numeric">${int(s.holders.length)}</td><td class="hf-numeric">${int(s.concentratedHolders)}</td><td class="hf-numeric hf-optional">${money(s.value)}</td><td class="hf-optional"><a class="hf-muted" href="/sectors/${s.sector}/">${esc(sectorName.get(s.sector))}</a></td></tr>`), 50))}` }));
  for (const s of stocks) {
    const holders = s.holders.length;
    write(`stocks/${s.slug}/index.html`, layout({ title: `${s.security.label} (${s.security.ticker}) 13F holders, ${Q}`, path: `/stocks/${s.slug}/`, current: '/stocks/', crumb: s.security.label, description: `${int(holders)} 13F filers held ${s.security.label} (${s.security.ticker}) at ${date(period)}: who opened, added, cut and sold out.`, body: `
      <a class="hf-back" href="/stocks/">← Stocks</a>
      ${head(`${esc(s.security.ticker)} · <a class="hf-inline-link" href="/sectors/${s.sector}/">${esc(sectorName.get(s.sector))}</a>`, s.security.label, date(period), '', 'hf-detailhead')}
      ${stats([['13F filers holding', int(holders)], ['Concentrated funds holding', int(s.concentratedHolders)], ['Concentrated funds: opened · sold out', `${int(s.opened)} · ${int(s.soldOut)}`]])}
      ${s.tv ? priceChart(s) : ''}
      ${historySection(s.history, [['Filers holding', h => int(h.holders), h => h.holders], ['Concentrated funds', h => int(h.concentrated)], ['Value held', h => money(h.value)]], partial ? period : null, 'Not in 13F filings yet')}
      ${section('Holders', `By value held, from each filer's latest 13F`, table([['Fund'], ['% of fund', 1], ['Value', 1], ['Shares', 1, 1], [`Since ${P}`]],
        s.holders.slice(0, STOCK_ROWS).map(h => `<tr><th scope="row"><a class="hf-name" href="${fundHref(h.fund)}">${esc(h.fund.name)}</a>${h.fund.concentrated || !h.fund.current ? `<span class="hf-subtext">${[h.fund.concentrated && 'concentrated', !h.fund.current && `${quarterLabel(h.fund.period)} report`].filter(Boolean).join(' · ')}</span>` : ''}</th><td class="hf-numeric">${pct(h.weight, 2)}</td><td class="hf-numeric">${money(h.value)}</td><td class="hf-numeric hf-optional">${int(h.shares)}</td><td>${change(h)}</td></tr>`), 25))}
      ${holders > STOCK_ROWS ? `<p class="hf-caption">Showing the ${STOCK_ROWS} largest of ${int(holders)} holders.</p>` : ''}` }));
  }

  // ETFs and listed funds: who holds them. Kept apart from Stocks, since an index fund is not a stock pick.
  const etfsByHolders = [...etfs].sort((a, b) => b.holders.length - a.holders.length || b.value - a.value);
  write('etfs/index.html', layout({ title: 'ETFs', path: '/etfs/', current: '/etfs/', description: `The ETFs and listed funds most held by 13F filers, from their latest filings.`, body: `
    ${head(`13F holdings · ${Q}`, 'ETFs', date(period), `${int(etfs.length)} ETFs and listed funds. Search finds any of them.`)}
    ${section(`The ${INDEX_ROWS} most held`, 'By number of 13F filers', table([['ETF or fund'], ['Filers', 1], ['Concentrated funds', 1], ['Value held', 1, 1]],
      etfsByHolders.slice(0, INDEX_ROWS).map(s => `<tr${tv(s)}><th scope="row">${stockLink(s)}</th><td class="hf-numeric">${int(s.holders.length)}</td><td class="hf-numeric">${int(s.concentratedHolders)}</td><td class="hf-numeric hf-optional">${money(s.value)}</td></tr>`), 50))}
    <p class="hf-caption">ETFs and funds show on fund pages and here, but not in the stock lists, sectors or rankings on Discover, since holding an index fund is not a stock pick. A fund's options on an ETF are listed on the fund's page.</p>` }));
  for (const s of etfs) {
    const holders = s.holders.length;
    write(`etfs/${s.slug}/index.html`, layout({ title: `${s.security.label} (${s.security.ticker}) 13F holders, ${Q}`, path: `/etfs/${s.slug}/`, current: '/etfs/', crumb: s.security.label, description: `${int(holders)} 13F filers held ${s.security.label} (${s.security.ticker}) at ${date(period)}: who opened, added, cut and sold out.`, body: `
      <a class="hf-back" href="/etfs/">← ETFs</a>
      ${head(`${esc(s.security.ticker)} · ${s.security.kind === 'fund' ? 'Fund' : 'ETF'}`, s.security.label, date(period), '', 'hf-detailhead')}
      ${stats([['13F filers holding', int(holders)], ['Concentrated funds holding', int(s.concentratedHolders)], ['Concentrated funds: opened · sold out', `${int(s.opened)} · ${int(s.soldOut)}`]])}
      ${s.tv ? priceChart(s) : ''}
      ${historySection(s.history, [['Filers holding', h => int(h.holders), h => h.holders], ['Concentrated funds', h => int(h.concentrated)], ['Value held', h => money(h.value)]], partial ? period : null, 'Not in 13F filings yet')}
      ${section('Holders', `By value held, from each filer's latest 13F`, table([['Fund'], ['% of fund', 1], ['Value', 1], ['Shares', 1, 1], [`Since ${P}`]],
        s.holders.slice(0, STOCK_ROWS).map(h => `<tr><th scope="row"><a class="hf-name" href="${fundHref(h.fund)}">${esc(h.fund.name)}</a>${h.fund.concentrated || !h.fund.current ? `<span class="hf-subtext">${[h.fund.concentrated && 'concentrated', !h.fund.current && `${quarterLabel(h.fund.period)} report`].filter(Boolean).join(' · ')}</span>` : ''}</th><td class="hf-numeric">${pct(h.weight, 2)}</td><td class="hf-numeric">${money(h.value)}</td><td class="hf-numeric hf-optional">${int(h.shares)}</td><td>${change(h)}</td></tr>`), 25))}
      ${holders > STOCK_ROWS ? `<p class="hf-caption">Showing the ${STOCK_ROWS} largest of ${int(holders)} holders.</p>` : ''}
      <p class="hf-caption">Shares held outright only. Calls and puts on this ETF are listed on each fund's page.</p>` }));
  }

  // Sectors
  write('sectors/index.html', layout({ title: 'Sectors', path: '/sectors/', current: '/sectors/', description: `Where concentrated funds' stock money sat in ${Q}.`, body: `
    ${head(`Sectors · ${Q}`, 'Sectors', date(period), `${int(concentratedWithPrior.length)} concentrated funds that filed both quarters${soFar}`)}
    ${section('All sectors', `Share of concentrated funds' stock money, against ${P}`, sectorTable)}` }));
  for (const s of sectorRows) {
    write(`sectors/${s.key}/index.html`, layout({ title: `${s.name}: what concentrated funds hold, ${Q}`, path: `/sectors/${s.key}/`, current: '/sectors/', crumb: s.name, description: `${s.name} stocks held by concentrated funds in ${Q}.`, body: `
      <a class="hf-back" href="/sectors/">← Sectors</a>
      ${head(`Sector · ${Q}`, s.name, date(period), '', 'hf-detailhead')}
      ${stats([['Share of their stock money', `${pct(s.share)} <small>${shift(s.share - s.was, 1, ' pts')} since ${P}</small>`], ['Positions opened', int(s.opened)], ['Sold out', int(s.soldOut)]])}
      ${section(`The ${SECTOR_ROWS} most held`, 'By concentrated funds holding', table([['Stock'], ['Concentrated funds', 1], ['Opened', 1], ['Sold out', 1], ['All filers', 1, 1]],
        s.stocks.slice(0, SECTOR_ROWS).map(x => `<tr${tv(x)}><th scope="row">${stockLink(x)}</th><td class="hf-numeric">${int(x.concentratedHolders)}</td><td class="hf-numeric">${int(x.opened)}</td><td class="hf-numeric">${int(x.soldOut)}</td><td class="hf-numeric hf-optional">${int(x.holders.length)}</td></tr>`), 25))}` }));
  }

  // Rankings: concentrated funds by what their reported holdings earned over the last four quarters.
  const ranked = funds.filter(f => f.concentrated && f.yearReturn != null).sort((a, b) => b.yearReturn - a.yearReturn);
  // Broad winners: ten or more positions, and no one stock behind more than half of a positive return.
  const broad = ranked.filter(f => f.holdings.length >= BROAD.minPositions && f.yearReturn > 0 && f.contributors.length && f.contributors[0].share <= BROAD.maxShare * f.yearReturn);
  const spyYear = benchmark.every(r => r != null) ? benchmark.reduce((n, r) => n * (1 + r), 1) - 1 : null;
  const beat = spyYear == null ? null : ranked.filter(f => f.yearReturn > spyYear).length;
  const quarters = [...benchmark.keys()].map(n => quarterLabel([period, prior, priorQuarter(prior), priorQuarter(priorQuarter(prior))][n])).reverse();
  const topContributor = f => {
    const c = f.contributors[0];
    if (!c) return '<span class="hf-muted">—</span>';
    const x = securities[c.i], page = stockOf.get(c.i);
    const tag = x.ticker ? `<span class="hf-ticker">${esc(x.ticker)}</span>` : '';
    const name = page ? `<a class="hf-position" href="${pageHref(page)}">${esc(x.label)}</a>` : `<span class="hf-position">${esc(x.label)}</span>`;
    return `${tag}${name}`;
  };
  const rankRow = (f, n) => `<tr><td class="hf-numeric hf-muted">${n + 1}</td><th scope="row"><a class="hf-name" href="${fundHref(f)}">${esc(f.name)}</a></th>
    <td class="hf-numeric">${tone(f.yearReturn)}</td><td class="hf-optional">${topContributor(f)}</td></tr>`;
  // Skill: concentrated funds by their shrunk excess return, at least four quarters measured.
  const skilled = funds.filter(f => f.concentrated && f.skill?.shrunk != null).sort((a, b) => b.skill.shrunk - a.skill.shrunk);
  const perYear = v => tone(4 * v);
  const skillColumns = [['#', 1], ['Fund'], ['Skill, per year', 1], ['Biggest contributor, 12 months', 0, 1]];
  const skillRow = (f, n) => `<tr><td class="hf-numeric hf-muted">${n + 1}</td><th scope="row"><a class="hf-name" href="${fundHref(f)}">${esc(f.name)}</a></th>
    <td class="hf-numeric">${perYear(f.skill.shrunk)}</td><td class="hf-optional">${topContributor(f)}</td></tr>`;
  const rankColumns = [['#', 1], ['Fund'], ['12 months', 1], ['Biggest contributor', 0, 1]];
  write('rankings/index.html', layout({ title: 'Fund rankings', path: '/rankings/', current: '/rankings/', description: `Concentrated funds ranked by what their reported holdings earned over the last 12 months, against the S&P 500.`, body: `
    ${head(`Rankings · ${quarters[0]} to ${quarters.at(-1)}`, 'Fund rankings', date(period), `${int(ranked.length)} concentrated funds with four quarters of holdings`)}
    ${stats([['S&P 500 (SPY), 12 months', spyYear == null ? '—' : `${signed(spyYear)}%`], ['Funds that beat it', beat == null ? '—' : `${int(beat)} <small class="hf-muted">of ${int(ranked.length)}</small>`], luck?.measured ? ['Records that beat luck', `${int(luck.significant)} <small class="hf-muted">luck alone would give about ${int(luck.expected)}</small>`] : ['Median fund', ranked.length ? `${signed(ranked[ranked.length >> 1].yearReturn)}%` : '—']])}
    ${skilled.length ? section('Most skilled, after luck', 'Return beyond similar stocks, adjusted for luck', table(skillColumns, skilled.slice(0, SKILL_ROWS).map(skillRow), 25), 'skill') : ''}
    ${section('Broad winners', `Best 12 months, ${BROAD.minPositions}+ positions, no one stock behind half the return`, table(rankColumns, broad.slice(0, BROAD_ROWS).map(rankRow), 50), 'broad')}
    ${section('Worst 12 months', 'The same funds, from the bottom', table(rankColumns, ranked.slice(-25).reverse().map((f, n) => rankRow(f, ranked.length - 1 - n)), 10), 'worst')}
    <p class="hf-caption">A fund's return here is what its reported stock positions earned if it held each quarter-end portfolio unchanged until the next quarter end, at the median price all 13F filers reported, without dividends, fees or trading in between. It ranks the portfolios funds disclosed, not the returns their investors got. "Skill" is the luck-adjusted return over stocks of the same sector and size, per year. The biggest contributor is the stock that added the most points to the 12-month return. Broad winners leaves out funds with fewer than ${BROAD.minPositions} positions or one stock behind more than half the return, since a single bet that paid off says little about a manager. Funds need four quarters of holdings priced at least 70% by value. When we tested it over 2024 to 2025, a fund's rank one year did not predict its rank the next (rank correlation −0.016), so a high rank is a record, not a forecast.</p>` }));

  // About
  // Old addresses from the server-rendered site
  for (const [from, to] of [['bets', '/#bets'], ['opened', '/#opened'], ['filings', '/'], ['following', '/'], ['methodology', '/'], ['coverage', '/'], ['developers', '/'], ['privacy', '/'], ['activity', '/'], ['record', '/'], ['bottlenecks', '/leopold/'], ['bottleneck', '/leopold/'], ['future', '/leopold/']]) {
    write(`${from}/index.html`, `<!doctype html><meta charset="utf-8"><title>Moved</title><link rel="canonical" href="${SITE}${to}"><meta name="robots" content="noindex"><meta http-equiv="refresh" content="0; url=${to}"><a href="${to}">Moved here</a>`);
  }
  // Leopold: Situational Awareness LP, the fund most visitors come to check on, as a short read of its latest 13F.
  const salp = funds.find(f => f.slug === 'situational-awareness');
  if (salp) {
    const f = salp, FQ = quarterLabel(f.period), FP = quarterLabel(priorQuarter(f.period));
    const list = items => items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
    const opened = f.holdings.filter(h => h.change === 'new'), added = f.holdings.filter(h => h.change === 'added'), cut = f.holdings.filter(h => h.change === 'cut');
    const top = f.holdings[0];
    const calls = f.options.filter(o => o.kind === 'call').sort((a, b) => b.value - a.value), puts = f.options.filter(o => o.kind === 'put').sort((a, b) => b.value - a.value);
    const optName = o => o.i == null ? esc(o.name) : label(o.i);
    const brief = [
      top && `Its largest position is ${label(top.i)}, at ${pct(top.weight)} of the fund's reported ${money(f.total)}.`,
      f.priorTotal && `Reported share holdings went from ${money(f.priorTotal)} in ${FP} to ${money(f.total)}, ${signed(f.total / f.priorTotal - 1, 0)}%.`,
      opened.length && `New this quarter: ${list(opened.map(h => `${label(h.i)} (${pct(h.weight)})`))}.`,
      added.length && `Added to ${list(added.map(h => label(h.i)))}.`,
      cut.length && `Cut ${list(cut.map(h => label(h.i)))}.`,
      f.sold.length && `Sold out of ${int(f.sold.length)} ${f.sold.length === 1 ? 'position' : 'positions'}, the largest ${list(f.sold.slice(0, 3).map(s => label(s.i)))}.`,
      calls.length && `Holds calls on ${money(calls.reduce((n, o) => n + o.value, 0))} of stock: ${list(calls.slice(0, 4).map(optName))}.`,
      puts.length && `Holds puts on ${money(puts.reduce((n, o) => n + o.value, 0))} of stock: ${list(puts.slice(0, 4).map(optName))}.`,
      f.yearReturn != null && `Its reported holdings returned ${signed(f.yearReturn)}% over the last four quarters.`,
    ].filter(Boolean);
    const flat = table([['Stock'], ['% of fund', 1], ['Value', 1], [`Since ${FP}`]], f.holdings.slice(0, FUND_ROWS).map(h => `<tr${tv(stockOf.get(h.i))}><th scope="row">${stockCell(h.i, false)}</th><td class="hf-numeric">${pct(h.weight)}</td><td class="hf-numeric">${money(h.value)}</td><td>${change(h)}</td></tr>`), 25);
    write('leopold/index.html', layout({ title: `What Leopold Aschenbrenner's fund holds, ${FQ}`, path: '/leopold/', current: '/funds/', description: `Situational Awareness LP, Leopold Aschenbrenner's fund: its ${FQ} 13F in plain words, with holdings, options and what it sold.`, body: `
      ${head('Leopold Aschenbrenner · Situational Awareness LP', "What Leopold's fund holds", date(f.period), `${FQ} 13F, filed ${date(f.report.filedAt)} · <a class="hf-inline-link" href="${secFiling(f.report)}" rel="noreferrer">SEC filing ↗</a>`)}
      ${stats([[`Reported value, ${shortDate(f.period)}`, money(f.total) + (f.priorTotal ? ` <small>${shift(f.total / f.priorTotal - 1, 0)} vs ${quarterLabel(priorQuarter(f.period))}</small>` : '')], ['Positions', int(f.holdings.length)], ['Opened · sold out', f.hasPrior ? `${int(opened.length)} · ${int(f.sold.length)}` : '—'], ...(f.options.length ? [['Stock under options', money(optionsTotal(f))]] : [])])}
      <section id="brief"><div class="hf-tabletop"><h2>The quarter in brief</h2><span>From the ${FQ} filing</span></div><ul class="hn-brief">${brief.map(b => `<li>${b}</li>`).join('')}</ul></section>
      ${section('Holdings', 'Largest first', flat, 'holdings')}
      ${optionsSection(f)}
      ${stakesSection(f, f.stakes, label)}
      ${raisedSection(leopold?.raised)}
      ${f.sold.length ? section('Sold out', `Held at ${date(priorQuarter(f.period))}, gone at ${date(f.period)}`, table([['Stock'], [`% of fund in ${FP}`, 1], [`Value in ${FP}`, 1]], f.sold.slice(0, SOLD_ROWS).map(s => `<tr${tv(stockOf.get(s.i))}><th scope="row">${stockCell(s.i, false)}</th><td class="hf-numeric">${pct(s.weight)}</td><td class="hf-numeric">${money(s.value)}</td></tr>`), 10), 'sold') : ''}
      ${historySection(f.history, [['Reported value', h => money(h.value), h => h.value], ['Positions', h => int(h.positions)], ['Return from holdings', h => h.ret == null ? '—' : tone(h.ret)]])}
      <p class="hf-caption">A 13F shows a fund's US-listed share and option positions at a quarter end, filed up to 45 days later. It leaves out shorts and options the fund sold. This page rebuilds every day, so a new filing shows up the next morning. <a class="hf-inline-link" href="${fundHref(f)}">Full fund page</a>.</p>` }));
  }
  write('404.html', layout({ title: 'Not found', path: '/404.html', current: '', noindex: true, description: 'Page not found.', body: `${head('404', 'Not found', '', 'Search for a fund or stock above, or go to <a class="hf-inline-link" href="/">Discover</a>.')}` }));

  // Search, sitemap, assets
  const index = [
    ...funds.map(f => [f.name, BASE + fundHref(f), 'f', '', Math.round(f.total / 1e6)]),
    ...stocks.map(s => [s.security.label, `${BASE}/stocks/${s.slug}/`, 's', s.security.ticker, Math.round(s.value / 1e6)]),
    ...etfs.map(s => [s.security.label, `${BASE}/etfs/${s.slug}/`, 'e', s.security.ticker, Math.round(s.value / 1e6)]),
  ];
  write('search.json', JSON.stringify(index));
  // lastmod: a fund's page changes when it files; the lists and the stock pages change with the newest filing.
  const newest = filed.at(-1) ?? builtAt.slice(0, 10);
  const urls = [...['/', '/funds/', '/stocks/', '/etfs/', '/sectors/', '/leopold/', '/rankings/', ...sectorRows.map(s => `/sectors/${s.key}/`)].map(u => [u, newest]), ...funds.map(f => [fundHref(f), f.report.filedAt]), ...stocks.map(s => [`/stocks/${s.slug}/`, newest]), ...etfs.map(s => [`/etfs/${s.slug}/`, newest])];
  write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(([u, day]) => `<url><loc>${SITE}${u}</loc><lastmod>${day}</lastmod></url>`).join('\n')}\n</urlset>\n`);
  write('robots.txt', `User-agent: *\nAllow: /\nSitemap: ${SITE}/sitemap.xml\n`);
  mkdirSync(path.join(out, 'assets'), { recursive: true });
  const site = path.join(root, '..', 'site');
  for (const file of ['site.css', 'search.js', 'price.js', 'holdings.js', 'sort.js']) copyFileSync(path.join(site, file), path.join(out, 'assets', file));
  cpSync(path.join(site, 'brand'), path.join(out, 'brand'), { recursive: true });
  for (const file of ['favicon.svg', 'favicon.ico', 'apple-touch-icon.png', 'icon-512.png']) copyFileSync(path.join(site, file), path.join(out, file));
  writeFileSync(path.join(out, '.nojekyll'), '');
  return { pages, bytes };
}

/**
 * A fund's latest Schedule 13D/13G per company (stakes near or over 5%), beyond its 13F. Flags a stake whose filing,
 * dated on the 13F's quarter end, counts more shares than the 13F lists for that company, counting calls.
 */
function stakesSection(f, stakes, label) {
  if (!stakes?.length) return '';
  const held = new Map();
  for (const h of f.holdings) held.set(h.i, (held.get(h.i) ?? 0) + h.shares);
  for (const o of f.options) if (o.i != null && o.kind === 'call') held.set(o.i, (held.get(o.i) ?? 0) + o.shares);
  const name = s => s.i != null ? label(s.i) : esc(s.issuer);
  const gaps = stakes.filter(s => s.i != null && s.shares && s.asOf === f.period && s.shares > 1.05 * (held.get(s.i) ?? 0));
  const notes = gaps.map(s => `<li>The fund's ${esc(s.form)} on ${name(s)} counts ${int(s.shares)} shares on ${date(s.asOf)}, but its 13F for the same day lists ${held.get(s.i) ? `only ${int(held.get(s.i))}, counting calls` : 'none'}. The two filings don't match, so the 13F may be leaving part of the position out.</li>`);
  const stake = s => s.percent == null ? '—' : !s.shares && !s.percent ? '<span class="hf-muted">Sold out</span>' : `${pct(s.percent)}${s.percent < 0.05 ? ' <small class="hf-muted">under 5%, last report</small>' : ''}`;
  const each = v => `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const cost = s => s.cost ? `${s.cost.approx ? 'about ' : ''}${each(s.cost.dollars / s.cost.shares)} a share <small class="hf-muted">${money(s.cost.dollars)} in all</small>` : '—';
  // One side of a filing's trades: the shares and the average price, weighted by size.
  const side = (rows, word) => rows.length ? `${word} ${int(rows.reduce((n, r) => n + Math.abs(r.shares), 0))} at ${each(rows.reduce((n, r) => n + Math.abs(r.shares) * r.price, 0) / rows.reduce((n, r) => n + Math.abs(r.shares), 0))}` : '';
  const trades = s => {
    if (!s.trades) return '—';
    const days = s.trades.rows.map(r => r.date).sort(), from = days[0], to = days.at(-1);
    const sides = [side(s.trades.rows.filter(r => r.shares > 0), 'Bought'), side(s.trades.rows.filter(r => r.shares < 0), 'Sold')].filter(Boolean).join(', ').replace(', Sold', ', sold');
    return `${sides} <small class="hf-muted">${from === to ? date(from) : `${from.slice(0, 4) === to.slice(0, 4) ? shortDate(from) : date(from)} to ${date(to)}`}${s.trades.left ? ` · ${int(s.trades.left)} other ${s.trades.left === 1 ? 'entry' : 'entries'} left out` : ''}</small>`;
  };
  const filing = s => `<a class="hf-inline-link" href="${s.url}" rel="noreferrer">${esc(s.form)} ↗</a>`;
  const paid = stakes.some(s => s.cost);
  const rows = stakes.map(s => `<tr><th scope="row">${name(s)}</th><td class="hf-numeric">${stake(s)}</td><td class="hf-numeric">${s.shares == null ? '—' : int(s.shares)}</td>${paid ? `<td>${cost(s)}</td>` : ''}<td>${date(s.asOf)}</td><td>${filing(s)}</td></tr>`);
  // Every filing behind those stakes, when there is more to show than the latest: how each stake changed, what a
  // 13D said the shares cost, and the trades it listed.
  const past = stakes.flatMap(s => s.history ?? []);
  const more = past.length > stakes.length || past.some(h => h.cost || h.trades);
  const pastRows = past.map(h => `<tr><th scope="row">${name(h)}</th><td>${date(h.asOf)}</td><td class="hf-numeric">${stake(h)}</td><td class="hf-numeric">${h.shares == null ? '—' : int(h.shares)}</td><td>${cost(h)}</td><td>${trades(h)}</td><td>${filing(h)}</td></tr>`);
  return `<section id="stakes"><div class="hf-tabletop"><h2>Big stakes in companies</h2><span>From 13D and 13G filings, beyond the 13F</span></div>${notes.length ? `<ul class="hn-brief">${notes.join('')}</ul>` : ''}${table([['Company'], ['Stake', 1], ['Shares', 1], ...(paid ? [['Cost it stated']] : []), ['As of'], ['Filing']], rows, 10)}
    <p class="hf-caption">A fund files a Schedule 13D or 13G when it owns more than 5% of a company's shares, often weeks before its next 13F, and amends it as the stake changes. These count shares it could get within 60 days, such as through warrants or calls, so they can run higher than a 13F, and they include companies listed outside the US. Shown here: the latest filing per company from the last two years.</p></section>
    ${more ? `<section id="stake-history"><div class="hf-tabletop"><h2>How those stakes changed</h2><span>Every 13D and 13G of the last two years</span></div>${table([['Company'], ['As of'], ['Stake', 1], ['Shares', 1], ['Cost it stated'], ['Trades it listed'], ['Filing']], pastRows, 10)}
    <p class="hf-caption">A Schedule 13D is the one filing where a fund states what it paid. The cost is the amount the filing says its shares cost, divided by the shares that amount covers; it can leave out commissions, and nothing updates it for later trades. The trades are the share purchases and sales the filing lists, usually for the 60 days before it or since the fund's last filing, with the average price for each side, so they don't cover the whole time between filings. They include deals made directly with the company; swaps, forwards, options and transfers between a manager's own funds are left out. A cost or a list of trades is left out when the filing doesn't state it plainly or its numbers don't check against each other, and a 13G asks for neither.</p></section>` : ''}`;
}

/** Each fund's Form D money raised (Leopold's page). */
function raisedSection(raised) {
  if (!raised?.length) return '';
  const rows = raised.map(r => `<tr><th scope="row">${esc(r.name)}</th><td class="hf-numeric">${money(r.raised)}</td><td class="hf-numeric">${r.investors == null ? '—' : int(r.investors)}</td><td><a class="hf-inline-link" href="${r.url}" rel="noreferrer">Form D, ${date(r.filed)} ↗</a></td></tr>`);
  return `<section id="raised"><div class="hf-tabletop"><h2>Money raised from investors</h2><span>From Form D filings, one per fund</span></div>${table([['Fund'], ['Raised since launch', 1], ['Investors', 1], ['Filing']], rows)}
    <p class="hf-caption">A Form D adds up the money investors have put into a private fund since it opened, not what the fund is worth today, and an offshore fund can feed money into the main one, so the two shouldn't be added. The adviser's registration, with its assets under management and owners, is on its <a class="hf-inline-link" href="https://adviserinfo.sec.gov/firm/summary/333011" rel="noreferrer">Form ADV ↗</a>.</p></section>`;
}

/**
 * The last four quarters, newest first. columns: [label, cell(summary) → HTML, bar(summary) → number?]; the
 * first column with a bar draws one beside its number, scaled to the largest quarter. A quarter still being
 * filed is marked "so far".
 */
function historySection(history, columns, partialPeriod = null, empty = 'Not filed') {
  if (history.filter(([, h]) => h).length < 2) return '';
  const [barLabel, , barOf] = columns.find(c => c[2]) ?? [];
  const most = Math.max(...history.map(([, h]) => (h && barOf ? barOf(h) : 0)));
  const rows = history.map(([q, h]) => {
    const label = `${quarterLabel(q)}${q === partialPeriod ? ' <span class="hf-muted">so far</span>' : ''}`;
    if (!h) return `<tr><th scope="row">${label}</th><td class="hf-muted" colspan="${columns.length}">${empty}</td></tr>`;
    return `<tr><th scope="row">${label}</th>${columns.map(([, cell, bar]) => `<td class="hf-numeric">${bar && most ? `<span class="hn-bar" style="width:${Math.max(2, Math.round(60 * bar(h) / most))}px" aria-hidden="true"></span>` : ''}${cell(h)}</td>`).join('')}</tr>`;
  });
  return section('Last four quarters', barLabel ? `Bars show ${barLabel.toLowerCase()}` : '', table([['Quarter'], ...columns.map(([label]) => [label, 1])], rows), 'history');
}

/** TradingView's delayed price chart, a year by default, in the site's colors. */
function priceChart(s) {
  const ticker = s.security.ticker;
  const config = {
    symbols: [[ticker, `${s.tv}|12M`]], chartOnly: false, width: '100%', height: '100%', locale: 'en', colorTheme: 'light', autosize: true, isTransparent: true,
    showVolume: false, showMA: false, hideDateRanges: false, hideMarketStatus: true, hideSymbolLogo: true, scalePosition: 'right', scaleMode: 'Normal',
    fontFamily: '-apple-system, BlinkMacSystemFont, Trebuchet MS, Roboto, Ubuntu, sans-serif', fontSize: '10', headerFontSize: 'medium',
    noTimeScale: false, valuesTracking: '1', changeMode: 'price-and-percent', chartType: 'area',
    backgroundColor: rgba('ink', 0), gridLineColor: rgba('textPrimary', 0.04), widgetFontColor: rgba('textBody'), fontColor: rgba('textTertiary'),
    lineColor: rgba('data1'), lineWidth: 2, lineType: 0, topColor: rgba('data1', 0.14), bottomColor: rgba('data1', 0),
    dateRanges: ['1m|30', '3m|60', 'ytd|1D', '12m|1D', '60m|1W', 'all|1M'],
    utm_source: 'heavynumbers.com', utm_medium: 'widget_new', utm_campaign: 'symbol-overview',
  };
  const link = `https://www.tradingview.com/symbols/${s.tv.replace(':', '-')}/`;
  return `<section id="price"><div class="hf-tabletop"><h2>Price</h2><span>${esc(s.tv)} · delayed</span></div>
    <iframe class="hn-chart" src="https://www.tradingview-widget.com/embed-widget/symbol-overview/?locale=en#${encodeURIComponent(JSON.stringify(config))}" title="${esc(ticker)} price chart, provided by TradingView" loading="lazy"></iframe>
    <p class="hn-credit"><a href="${link}" rel="noopener nofollow">${esc(ticker)} chart</a> by TradingView</p></section>`;
}

/** eyebrow and small are HTML; title is text. */
function head(eyebrow, title, period, small, cls = '') {
  return `<div class="hf-pagehead ${cls}"><div><div class="hf-eyebrow">${eyebrow}</div><h1>${esc(title)}</h1></div>${period ? `<div class="hf-period">${esc(period)}<small>${small}</small></div>` : `<div class="hf-period"><small>${small}</small></div>`}</div>`;
}
function stats(items) {
  return `<div class="hf-stats${items.length === 4 ? ' hf-stats4' : ''}">${items.map(([label, value]) => `<div><span>${esc(label)}</span><strong>${value}</strong></div>`).join('')}</div>`;
}
function section(title, note, body, id = '') {
  return `<section${id ? ` id="${id}"` : ''}><div class="hf-tabletop"><h2>${esc(title)}</h2><span>${esc(note)}</span></div>${body}</section>`;
}
/**
 * columns: [label, numeric?, optional?]. With show, rows past the first show are hidden behind a "Show all"
 * button (site/holdings.js); a list only a few rows longer shows whole.
 */
function table(columns, rows, show = 0) {
  if (!rows.length) return '<div class="hf-empty">Nothing this quarter.</div>';
  const clip = show && rows.length > show + 3;
  const body = clip ? rows.map((row, n) => n < show ? row : row.replace(/^<tr/, '<tr class="hn-x"')) : rows;
  const html = `<div class="hf-tablewrap"><table class="hf-table"><thead><tr>${columns.map(([label, numeric, optional]) => `<th scope="col"${numeric || optional ? ` class="${[numeric && 'hf-numeric', optional && 'hf-optional'].filter(Boolean).join(' ')}"` : ''}>${esc(label)}</th>`).join('')}</tr></thead><tbody>${body.join('')}</tbody></table></div>`;
  return clip ? `<div class="hn-clip">${html}<button type="button" class="hn-more">Show ${int(rows.length - show)} more</button></div>` : html;
}

const NAV = [['/', 'Discover'], ['/funds/', 'Funds'], ['/stocks/', 'Stocks'], ['/etfs/', 'ETFs'], ['/sectors/', 'Sectors']];
// One colour per popular-fund card, for its monogram and its largest-position bar, each dark enough for white initials.
const HUES = ['#008751', '#5b4cf0', '#bd530a', '#0b7db5', '#d11a6a', '#8f6b00'];
// The funds on Discover's Popular funds row, with the person readers know them by. Missing slugs are skipped.
const POPULAR = [['situational-awareness', 'Leopold Aschenbrenner'], ['thiel-macro', 'Peter Thiel'], ['pershing-square', 'Bill Ackman'], ['berkshire-hathaway', 'Greg Abel'], ['duquesne-family-office', 'Stanley Druckenmiller'], ['appaloosa', 'David Tepper']];
function layout({ title, description, path: pagePath, current, body, noindex = false, crumb = null }) {
  // Breadcrumbs for search engines on pages under a list: Funds › Berkshire Hathaway Inc.
  const section = crumb && NAV.find(([href]) => href === current);
  const crumbs = section ? `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [[section[1], section[0]], [crumb, pagePath]].map(([name, href], n) => ({ '@type': 'ListItem', position: n + 1, name, item: `${SITE}${href}` })) }).replace(/</g, '\\u003c')}</script>` : '';
  const nav = NAV.map(([href, label]) => `<a href="${href}"${href === current ? ' aria-current="page"' : ''}>${label}</a>`).join('');
  const full = `${title} · Heavy Numbers`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(full)}</title><meta name="description" content="${esc(description)}"><link rel="canonical" href="${SITE}${pagePath}">
<meta property="og:title" content="${esc(full)}"><meta property="og:description" content="${esc(description)}"><meta property="og:image" content="${SITE}/icon-512.png"><meta property="og:url" content="${SITE}${pagePath}"><meta property="og:type" content="website"><meta property="og:site_name" content="Heavy Numbers"><meta name="twitter:card" content="summary"><meta name="theme-color" content="#ffffff">${noindex ? '<meta name="robots" content="noindex">' : ''}
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Public+Sans:wght@400..800&amp;display=swap">
<link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><link rel="stylesheet" href="/assets/site.css"><meta name="hn-base" content="/"><script src="/assets/search.js" defer></script><script src="/assets/price.js" defer></script><script src="/assets/holdings.js" defer></script><script src="/assets/sort.js" defer></script><noscript><style>.hn-x{display:table-row}.hn-more{display:none}</style></noscript>${crumbs}</head>
<body><div class="hf-app"><header class="hf-header"><a href="/" class="hf-brand" aria-label="Heavy Numbers home"><svg class="hf-mark" viewBox="0 0 160 110" aria-hidden="true"><path d="M0 0H30V43H65V0H100L130 55V0H160V110H125L95 55V110H65V67H30V110H0Z"/></svg><span class="hf-word">Heavy Numbers</span></a>
<div class="hs-search"><input type="search" placeholder="Search funds and stocks" aria-label="Search funds and stocks" autocomplete="off"><div class="hs-results" role="listbox" hidden></div></div>
<nav class="hf-desktop-nav" aria-label="Main navigation">${nav}</nav>
<details class="hf-mobile-menu"><summary aria-label="Navigation menu"><span>Menu</span><svg viewBox="0 0 24 16" fill="none" aria-hidden="true"><path d="M0 4h24M0 12h24" stroke="currentColor" stroke-width="1.5"/></svg></summary><nav aria-label="Mobile navigation">${nav}</nav></details></header>
<main class="hf-main">${body}</main>
<footer class="hf-footer"><span>Heavy Numbers · Data from SEC 13F filings. Not investment advice.</span><a href="/rankings/">Rankings</a></footer></div></body></html>`;
}

