// What a Schedule 13D says beyond the stake itself: the dollars paid for it (Item 3) and the trades of the 60 days
// before it (Item 5(c)), which sit in free text or in an exhibit table that every filing agent lays out its own way.
// Both readers refuse anything they are not sure of, so a stake shows no cost or trades rather than wrong ones.
// Regex and string handling only.

// ---------- Item 3: cost ----------
const NUM = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?`;
const USD = new RegExp(String.raw`(?:US|U\.S\.)?\s?\$\s?(${NUM})(?:\s?(million|billion)\b)?`, 'gi');
const UNIT = String.raw`(?:[A-Z][\w.]*\s){0,4}?(?:shares|ADSs?|units|Shares|Units)\b`;
const NONUSD = /(?:\b(?:C|CA|CDN|A|AU|HK|NZ|S|NT|R)\$)|[€£¥₪]|\b(?:CAD|EUR|GBP|HKD|AUD|NIS|ILS|RMB|CNY|JPY|CHF|SEK|NOK|euros?|pounds sterling|Canadian dollars|yen|pesos|pence)\b|\bCdn\s?\$|\bCDN \$/;
const INCR = /\badditional\b|in this Amendment|in the Offering|since the (?:most recent|last|prior|filing|date)|\bsupplemented\b|amended (?:to add|by adding|by inserting)|\b(?:On|From|Between|Since) (?:or about )?(?:January|February|March|April|May|June|July|August|September|October|November|December) \d/i;
const RESTATE = /amended and restated/i;
const DERIV = /\b(?:warrants?|options?|swaps?|forwards?|convertible|pre-funded|preferred|notes?|derivatives?)\b/i;
const NONCASH = /\b(?:merger|business combination|spin-?off|distribut\w+|conver(?:t|sion)\w*|in exchange|exchanged|gift\w*|inherit\w*|bequest|grant\w*|award\w*|vest\w*|restricted|compensation|founder\w*|reinvestment|no consideration|contribut\w+)\b/i;
const TOTAL = /aggregate (?:purchase price|cost|consideration)|total (?:cost|purchase price)|amount of funds used|total of|expended an aggregate|aggregate amount/i;
const val = (n, scale) => Number(n.replace(/,/g, '')) * (scale ? (/b/i.test(scale) ? 1e9 : 1e6) : 1);
const HELD = /\b(?:issuable|exercisable|convertible into)\b|shares? underlying|(?<!exercised (?:the )?(?:pre-?funded )?)(?:warrants?|options?) to (?:purchase|acquire)/i;
const HELD25 = /\b(?:shares?|stock)\b[^.]{0,60}\band (?:the )?(?:pre-?funded )?(?:warrants|options|notes)\b[^.]{0,60}\breported (?:herein|in this)|\bincludes?\b[^.]{0,160}\b(?:issuable|underlying|upon (?:the )?(?:exercise|conversion))/i;
const HELD6 = /physically[- ]settled|options? (?:relating to|to purchase|to acquire|referencing) /i;
/**
 * The cost a Schedule 13D states in Item 3 for the shares it reports: { dollars, shares, approx } or { refuse }.
 * `raw` is the Item 3 text, `owned` the cover page's share count, `context` the cover-page comments and `item6` the
 * Item 6 text. Refuses whenever the figure might not be the cash cost of exactly the shares counted: an amendment
 * that only adds to Item 3, shares under options or warrants, shares that came without a purchase, other currencies.
 */
export function costFrom(raw, owned, context = '', item6 = '', items25 = '') {
  const t = raw.replace(/\s+/g, ' ').trim();
  if (!t) return { refuse: 'no Item 3 text' };
  if (NONUSD.test(t)) return { refuse: 'non-USD' };
  if (HELD.test(context) || HELD6.test(item6) || HELD25.test(items25)) return { refuse: 'stake includes shares under options/warrants/convertibles' };
  // PAIR mode: "aggregate purchase price of the N Shares ... is approximately $X"
  const pairRe = new RegExp(String.raw`(?:aggregate|total) (?:purchase price|cost) of the (?:ADSs representing )?(${NUM}) ${UNIT}([^$]{0,220}?)\b(?:is|was) (approximately |approximately of )?\$(${NUM})(?!\d|[.,]\d| ?(?:million|billion))(?=(.{0,60}))`, 'g');
  const pairs = [...t.matchAll(pairRe)];
  const amounts = [...t.matchAll(USD)].filter(m => !/^\s*(?:per\b|par\b)/i.test(t.slice(m.index + m[0].length, m.index + m[0].length + 12)) && !/par value(?: of)? ?$/i.test(t.slice(Math.max(0, m.index - 14), m.index)));
  if (pairs.length) {
    if (pairs.some(p => /\(including \$|forward|swap|option|warrant/i.test(p[5]) || DERIV.test(p[2]))) return { refuse: 'derivative cost mixed in' };
    const shares = pairs.reduce((s, p) => s + val(p[1]), 0), dollars = pairs.reduce((s, p) => s + val(p[4]), 0);
    // every remaining dollar amount must be one of the pairs (else an unpaired figure exists)
    if (amounts.length !== pairs.length) return { refuse: `unpaired dollar figures (${amounts.length} amounts, ${pairs.length} pairs)` };
    if (owned && shares > owned * 1.005) return { refuse: 'pair shares exceed stake' };
    if (owned && shares < owned * 0.9) return { refuse: `pairs cover ${(100 * shares / owned).toFixed(0)}% of stake` };
    return { dollars, shares, approx: pairs.some(p => p[3]), mode: 'pairs', n: pairs.length, commissions: /excluding (?:brokerage )?commissions/i.test(t) ? 'excluded' : /including (?:brokerage )?commissions/i.test(t) ? 'included' : null };
  }
  if (INCR.test(t) && !RESTATE.test(t)) return { refuse: 'incremental or supplement-only' };
  if (DERIV.test(t)) return { refuse: 'derivatives/other securities mentioned' };
  if (NONCASH.test(t)) return { refuse: 'non-cash acquisition mentioned' };
  if (amounts.length === 0) return { refuse: 'no dollar figure' };
  if (amounts.length > 1) return { refuse: 'several dollar figures' };
  const m = amounts[0];
  if (/margin|\bloans?\b|borrow|outstanding under|credit facilit/i.test(t.slice(Math.max(0, t.lastIndexOf('. ', m.index) + 1), t.indexOf('. ', m.index) < 0 ? t.length : t.indexOf('. ', m.index)))) return { refuse: 'figure is a loan, not a cost' };
  const sent = t.slice(Math.max(0, t.lastIndexOf('. ', m.index) + 1), m.index + m[0].length);
  if (!TOTAL.test(sent) && !/paid to acquire|to acquire the|acquired with/i.test(t.slice(Math.max(0, m.index - 200), m.index + 200))) return { refuse: 'figure not labelled a total' };
  // a share count stated beside the figure wins over the cover page
  const near = t.slice(Math.max(0, m.index - 220), m.index + 220).match(new RegExp(String.raw`\b[Tt]he (${NUM}) ${UNIT}`));
  const stated = near ? val(near[1]) : null;
  if (stated && owned && Math.abs(stated - owned) / owned > 0.005) return { dollars: val(m[1], m[2]), shares: stated, approx: /approximately\s*$/.test(t.slice(0, m.index)) || !!m[2], mode: 'single+stated', note: 'stated count differs from cover' };
  if (!owned) return { refuse: 'no share count' };
  return { dollars: val(m[1], m[2]), shares: stated ?? owned, approx: /approximately\s*$/.test(t.slice(0, m.index)) || !!m[2], mode: 'single', directOnly: /directly (?:held|owned)/i.test(sent) };
}
/** statedCost for a filing's primary_doc.xml and the share count read from its cover page. */
export function statedCost(xml, owned) {
  const all = name => [...xml.matchAll(new RegExp(`<(?:\\w+:)?${name}>([\\s\\S]*?)</(?:\\w+:)?${name}>`, 'gi'))].map(m => decode(m[1])).join(' ');
  return costFrom(all('fundsSource'), owned, all('commentContent'), all('contractDescription'), `${all('filingPersonName')} ${all('percentageOfClassSecurities')}`);
}

// ---------- Item 5(c): trades ----------
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"', ndash: '-', mdash: '-', bull: '', middot: '' };
const decode = s => s
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
  .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m)
  .replace(/[\u00a0\u2007\u202f]/g, ' ').replace(/[\u2010-\u2015\u2212]/g, '-').replace(/[\u2018\u2019]/g, "'").replace(/\u200b/g, '');
const text = h => decode(h.replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
  .replace(/<sup[^>]*>[\s\S]*?<\/sup>/gi, ' ⁽ ') // footnote markers become a visible token, never digits glued to numbers
  .replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const tag = (xml, n) => decode(xml.match(new RegExp(`<(?:\\w+:)?${n}>([\\s\\S]*?)</(?:\\w+:)?${n}>`, 'i'))?.[1] ?? '').trim();

// ---------- dates, numbers ----------
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const iso = (y, m, d) => {
  if (y < 100) y += 2000;
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null;
};
/** A cell that is one date and nothing else (trailing * or (1) footnote marks allowed). */
function parseDate(s) {
  s = s.replace(/\s*(\*+|⁽|\(\d{1,2}\)|\([a-z]\))\s*/gi, ' ').trim();
  let m;
  if ((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/))) return iso(+m[3], +m[1], +m[2]);
  if ((m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/))) return iso(+m[1], +m[2], +m[3]);
  if ((m = s.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})$/)) && MONTHS[m[1].toLowerCase().slice(0, m[1].length >= 4 && m[1].toLowerCase().startsWith('sept') ? 4 : 3)])
    return iso(+m[3], MONTHS[m[1].toLowerCase().slice(0, 3)], +m[2]);
  return null;
}
/** Signed integer share count. "(1,234)", "-1,234", "1,234.00", "1,234*". Null for anything else. */
function parseShares(s) {
  if (!/^\(\d+\)$/.test(s.trim())) s = s.replace(/\s*(\*+|⁽|\(\d{1,2}\)|\([a-z]\))\s*$/i, '');
  s = s.replace(/\s+/g, '');
  const m = s.match(/^(\()?(-)?([\d,]+)(?:\.(0+))?(\))?$/);
  if (!m || (!!m[1] !== !!m[5])) return null;
  if (!/^\d{1,3}(,\d{3})*$|^\d+$/.test(m[3])) return null; // "59,3671" style glued footnotes refused
  const n = Number(m[3].replace(/,/g, ''));
  return n === 0 ? null : (m[1] || m[2] ? -n : n);
}
/** Per-share price: "$13.8804", "13.19 (1)", "US$1.30", "$ 42.42". Ranges, N/A, other currencies -> null. */
function parsePrice(s) {
  s = s.replace(/\s*(\*+|⁽|\(\d{1,2}\)|\([a-z]\))\s*/gi, ' ').trim();
  const m = s.match(/^(?:US\s?)?\$?\s?(\d{1,3}(?:,\d{3})*|\d+)(\.\d+)?$/);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, '') + (m[2] ?? ''));
  return n > 0 ? n : null;
}
const BUY = /\b(buy|bought|purchase[ds]?|acqui(?:red|sition)|long)\b/i;
const SELL = /\b(sell|sold|sales?|dispos(?:ed|ition|al))\b/i;
const NONTRADE = /\b(swaps?|options?|calls?|puts?|forwards?|warrants?|exercis\w*|conver\w*|exchangeable|gifts?|donat\w*|distribut\w*|in[- ]kind|transfer\w*|vest\w*|rsus?|dividend|reinvest\w*|drip|redempt\w*|tender\w*|grant\w*|award\w*|settle\w*|withh\w*|preferred|units?|notes?|debentures?|rebalanc\w*)\b/i;

// ---------- HTML tables as a grid (colspan-aware) ----------
function grid(tableHtml) {
  const rows = [];
  for (const tr of tableHtml.match(/<tr[\s\S]*?<\/tr>/gi) ?? []) {
    const cells = [];
    for (const m of tr.matchAll(/<t([dh])([^>]*)>([\s\S]*?)<\/t[dh]>/gi)) {
      const span = Math.max(1, Math.min(20, +(m[2].match(/colspan\s*=\s*"?(\d+)/i)?.[1] ?? 1)));
      const t = text(m[3]);
      cells.push({ t, span });
    }
    // Columns by position, then glue "$" / ")" / "%" fragments that typesetters put in their own cells.
    const pos = []; let c = 0;
    for (const cell of cells) { pos.push({ t: cell.t, from: c, to: c + cell.span - 1 }); c += cell.span; }
    const glued = [];
    for (const p of pos) {
      if (!p.t) continue;
      const last = glued[glued.length - 1];
      if (last && /^(\)|%|\)%)$/.test(p.t)) { last.t += p.t; last.to = p.to; continue; }
      if (last && /^(\$|\(|\(\$|US\$|\$\()$/.test(last.t)) { last.t = (last.t + p.t).replace('$(', '($'); last.to = p.to; continue; }
      glued.push({ ...p });
    }
    rows.push(glued);
  }
  return rows;
}

// Header roles. Order matters: the first role whose test matches a header cell wins for that cell.
const ROLES = [
  ['range', h => /range|minimum|maximum|\blow\b|\bhigh\b/i.test(h)],
  ['total', h => /total|aggregate (purchase|sale)? ?price|trade amount|amount reinvested|(?<!unit )cost(?! per)|proceeds|consideration/i.test(h) && !/per share|per unit/i.test(h)],
  ['strike', h => /strike|exercise price|expiration/i.test(h)],
  ['date', h => /\bdate\b|trade day/i.test(h)],
  ['price', h => /price|per share|cost per|unit cost/i.test(h)],
  ['sold', h => /(shares?|securities|amount|number|quantity)[^]*\bsold\b/i.test(h) && !/purchased|acquired|\(sold\)|\/ ?\(?sold/i.test(h)],
  ['bought', h => /(shares?|securities|amount|number|quantity)[^]*\b(purchased|acquired|bought)\b/i.test(h) && !/sold|disposed/i.test(h)],
  ['qty', h => /shares|securities|amount|number|quantity|units/i.test(h)],
  ['side', h => /buy|sell|purchase or sale|nature|type|transaction|how effected|effected/i.test(h)],
  ['security', h => /security|class|instrument/i.test(h)],
  ['person', h => /name|reporting person|fund|entity|party|account|holder|effected by|seller|purchaser/i.test(h)],
];
function headerOf(row) {
  const cols = [];
  for (const c of row) {
    if (c.t.length > 80 || /contracts?\b/i.test(c.t) || NONUSD.test(c.t) || /\bGBp\b|\bp\)|pence/.test(c.t)) return null; // long text, derivative contracts, another currency
    const role = ROLES.find(([, test]) => test(c.t))?.[0];
    if (!role) return null;
    cols.push({ ...c, role });
  }
  const has = r => cols.some(c => c.role === r);
  if (!has('date') || !has('price') || !(has('qty') || has('bought') || has('sold'))) return null;
  if (cols.filter(c => c.role === 'price').length > 1 || cols.filter(c => c.role === 'date').length > 1) return null;
  return cols;
}
// Two-line headers ("Transaction" over "Date"): merge a row into the next by column overlap.
function mergeHeader(a, b) {
  return b.map(cb => ({ ...cb, t: [...a.filter(ca => ca.from <= cb.to && ca.to >= cb.from).map(ca => ca.t), cb.t].join(' ') }));
}

/** Find data cell for a header column by position overlap. */
const cellFor = (row, col) => row.filter(c => c.from <= col.to && c.to >= col.from);

function parseTableStream(html, ctx) {
  const tables = html.match(/<table[\s\S]*?<\/table>/gi) ?? [];
  let header = null, person = '', found = false;
  const trades = [], excluded = [];
  let cursor = 0;
  for (const t of tables) {
    const at = html.indexOf(t, cursor);
    const between = text(html.slice(cursor, at));
    cursor = at + t.length;
    if (between && between.length < 120 && !/\d{2,}/.test(between) && /[A-Z]{3,}|L\.?P\.?|LLC|Ltd|Fund|Trust/.test(between)) person = between;
    const rows = grid(t);
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const h = headerOf(row) ?? (i + 1 < rows.length && !rows[i].some(c => parseDate(c.t)) ? headerOf(mergeHeader(row, rows[i + 1])) : null);
      if (h) { header = h; found = true; if (!headerOf(row)) i++; continue; }
      if (!header) continue;
      const dateCells = row.filter(c => parseDate(c.t));
      if (!dateCells.length) {
        if (row.length === 1 && !/\d{2,}/.test(row[0].t) && row[0].t.length < 120) person = row[0].t; // fund heading between tables
        else if (row.some(c => /^\(?\$?[\d,]+(\.\d+)?\)?$/.test(c.t)) && row.length >= 3) return { refuse: `row without a date: ${row.map(c => c.t).join(' | ')}` };
        continue;
      }
      const get = role => header.filter(c => c.role === role).map(col => cellFor(row, col).map(c => c.t).join(' ').trim());
      const dateS = get('date')[0] ?? '', priceS = get('price')[0] ?? '';
      const date = parseDate(dateS);
      if (!date) return { refuse: `date cell not in date column: ${row.map(c => c.t).join(' | ')}` };
      const label = [...get('side'), ...get('security')].join(' ');
      const who = get('person')[0] || person;
      const raw = row.map(c => c.t).join(' | ');
      // Quantity and its sign.
      let shares = null;
      const b = get('bought')[0], s = get('sold')[0], q = get('qty')[0];
      if (b !== undefined || s !== undefined) {
        const pb = b ? parseShares(b) : null, ps = s ? parseShares(s) : null;
        if ((pb && ps) || (!pb && !ps)) return { refuse: `ambiguous bought/sold columns: ${raw}` };
        shares = pb ? Math.abs(pb) : -Math.abs(ps);
      } else {
        shares = q ? parseShares(q) : null;
        if (shares == null) {
          if (NONTRADE.test(label) || /n\/a|—|-/.test(q ?? '')) { excluded.push({ date, raw, why: 'non-share row' }); continue; }
          return { refuse: `unreadable quantity "${q}": ${raw}` };
        }
        const qh = header.find(c => c.role === 'qty').t;
        const sellWord = SELL.test(label), buyWord = BUY.test(label);
        if (sellWord && buyWord) return { refuse: `side says both buy and sell: ${raw}` };
        if (sellWord) shares = -Math.abs(shares);
        else if (buyWord) { if (shares < 0) return { refuse: `buy with negative quantity: ${raw}` }; }
        else if (shares > 0 && /\bsold\b/i.test(qh) && !/purchased|acquired/i.test(qh)) shares = -shares;
        else if (shares > 0 && !/purchased|acquired|bought/i.test(qh) && !NONTRADE.test(label)) return { refuse: `no way to tell buy from sell: ${raw}` };
      }
      if (NONTRADE.test(label) && !/common|ordinary|class [a-c] (common|ordinary)|shares of beneficial interest/i.test(label.replace(NONTRADE, ''))) { excluded.push({ date, shares, raw, why: 'non-share or non-market transaction' }); continue; }
      if (NONTRADE.test(label)) { excluded.push({ date, shares, raw, why: 'non-market transaction' }); continue; }
      if (get('security').length && !ctx.classOk(get('security').join(' '))) { excluded.push({ date, shares, raw, why: 'other security' }); continue; }
      const price = parsePrice(priceS);
      if (price == null) {
        if (/^(n\/a|—|-|0|\$0(\.0+)?|0\.0+)\s*(\*+|⁽|\(\d+\))?$/i.test(priceS.trim()) || !priceS) { excluded.push({ date, shares, raw, why: 'no price' }); continue; }
        return { refuse: `unreadable price "${priceS}": ${raw}` };
      }
      const total = get('total')[0];
      if (total) { const tv = parsePrice(total.replace(/[()]/g, '')); if (tv && Math.abs(tv - Math.abs(shares) * price) > 0.02 * tv + 1) return { refuse: `price x shares disagrees with total: ${raw}` }; }
      trades.push({ date, shares, price, who });
    }
  }
  return found ? { trades, excluded } : { refuse: 'no trade table header' };
}

// ---------- prose in transactionDesc ----------
const DATE_WORDS = '(?:(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)\\.? \\d{1,2}, \\d{4}|\\d{1,2}/\\d{1,2}/\\d{2,4})';
const SENT = new RegExp(`^(?:On|Also on) (${DATE_WORDS}),? (?:through open market transactions, )?(?:(?:[Tt]he )?[A-Z][\\w.&',\\- ]{0,80}? )?(purchased|sold|acquired|bought) (?:an aggregate of )?([\\d,]+) (?:shares|Shares|units)(?: of [^$]{0,80}?)?(?: in the open market| in open market transactions| on the open market)? (?:at|for) (?:the |a )?(?:(?:weighted )?average )?(?:price of |price per share of )?\\$(\\d+(?:\\.\\d+)?)(?: per (?:share|Share|unit))?\\.?$`);
function parseProse(td) {
  const sentences = td.replace(/\s+/g, ' ').split(/(?<=\.)\s+(?=[A-Z(])|(?<=:)\s+(?=(?:On|Also on) )/);
  const trades = [];
  let tradeLike = 0;
  for (const s of sentences) {
    const looks = /\b(purchased|sold|acquired|bought|disposed)\b/i.test(s) && /\d{1,3}(,\d{3})+|\d{3,}/.test(s);
    if (!looks) continue;
    tradeLike++;
    if (NONTRADE.test(s) || /underwrit|private placement|offering|from the issuer/i.test(s)) return { refuse: `non-market or derivative trade in prose: ${s.slice(0, 160)}` };
    const m = s.trim().match(SENT);
    if (!m || (s.match(/\b(purchased|sold|acquired|bought)\b/gi) ?? []).length > 1) return { refuse: `prose sentence not in a recognized form: ${s.slice(0, 160)}` };
    const date = parseDate(m[1]);
    const n = Number(m[3].replace(/,/g, ''));
    if (!date || !/^\d{1,3}(,\d{3})*$|^\d+$/.test(m[3])) return { refuse: `bad date or number: ${s.slice(0, 160)}` };
    trades.push({ date, shares: /sold/i.test(m[2]) ? -n : n, price: Number(m[4]), who: '' });
  }
  return tradeLike ? { trades, excluded: [] } : null;
}

// ---------- locating the source ----------
const NONE = /\b(no|not|none of)\b[^.]{0,120}\b(transactions?|effected|engaged|entered)\b|^not applicable\.?$/i;
/**
 * The share trades a Schedule 13D lists for the 60 days before it. `docs` are the filing's exhibits as
 * { type, desc, name, html }. Returns { status, trades: [{ date, shares, price, who }], excluded, reason }: status is
 * 'trades', 'none' (the filing says there were none), 'not-amended' (an amendment that leaves Item 5(c) alone) or
 * 'refuse'. Shares are signed, negative for a sale. Rows that aren't market trades in the shares are left out.
 */
export function tradesOf({ xml, docs, filed }) {
  const td = tag(xml, 'transactionDesc');
  const event = (m => m ? `${m[3]}-${m[1]}-${m[2]}` : null)(tag(xml, 'dateOfEvent').match(/^(\d{2})\/(\d{2})\/(\d{4})$/));
  const classTitle = tag(xml, 'securitiesClassTitle');
  const owned = Math.max(0, ...[...xml.matchAll(/<aggregateAmountOwned>([\d.]+)</g)].map(m => +m[1]));
  const ctx = { classOk: s => /common|ordinary|shares|stock/i.test(s) && !/preferred|forward|swap|option|warrant|unit|note/i.test(s) || s.toLowerCase().includes(classTitle.toLowerCase()) };
  if (!td) return { status: 'not-amended', trades: [] }; // amendment that leaves Item 5(c) alone: say nothing
  const ID = '(?:[0-9]+(?:\\.[0-9]+)?|[A-Z](?:-\\d)?)(?![\\w])';
  const refs = [...td.matchAll(new RegExp(`\\b(Exhibit|Schedule|Annex|Appendix|Attachment)(?:s|es|ices)?\\s*(?:No\\.\\s*)?(${ID}(?:\\s*(?:,|and|&|,\\s*and)\\s*${ID})*)`, 'g'))]
    .flatMap(m => m[2].split(/\s*(?:,\s*and|,|and|&)\s*/).map(id => ({ kind: m[1], id })))
    .filter(r => !(r.kind === 'Schedule' && /^13/.test(r.id)));
  const mentionsElsewhere = refs.length > 0 || /\b(except as|set forth (?:in|on|below|above)|described (?:in|below|above)|incorporated (?:herein )?by reference)\b/i.test(td);
  const tableDocs = docs.filter(d => /^EX-/i.test(d.type) && /\.html?$/i.test(d.name) && d.html.length < 2e6);
  let result = null, source = null;
  if (refs.length) {
    const score = d => {
      const head = text(d.html.slice(0, 6000)).slice(0, 600);
      return refs.some(r => (r.kind === 'Exhibit' && d.type.replace(/^EX-/i, '') === r.id) ||
        new RegExp(`\\b${r.kind}\\s*${r.id.replace('.', '\\.')}\\b`, 'i').test(d.desc + ' ' + head)) ? 2 : 0;
    };
    const cands = tableDocs.map(d => ({ d, s: score(d) })).filter(x => x.s).map(x => x.d);
    const pool = cands.length ? cands : tableDocs; // e.g. Saba: "Schedule A" lives in EX-16
    const parsed = pool.map(d => ({ d, r: parseTableStream(d.html, ctx) })).filter(x => !(x.r.refuse === 'no trade table header'));
    const missing = refs.find(r => r.kind === 'Exhibit' && /^\d/.test(r.id) && !docs.some(d => d.type.replace(/^EX-/i, '') === r.id));
    if (missing) return { status: 'refuse', reason: `Exhibit ${missing.id} is not in this filing`, trades: [] };
    if (parsed.length === 1 && /\$\s?\d/.test(td) && parseProse(td)) return { status: 'refuse', reason: 'trades in both Item 5(c) and an exhibit', trades: [] };
    if (parsed.length === 1) { result = parsed[0].r; source = parsed[0].d.name; }
    else if (parsed.length > 1) return { status: 'refuse', reason: `${parsed.length} exhibits hold trade tables`, trades: [] };
  }
  const textRows = td.split('\n').filter(l => new RegExp(DATE_WORDS).test(l) && /\d[\d,]{2,}\s{2,}|\s{2,}\$?\d/.test(l)).length;
  if (!result && textRows >= 2) return { status: 'refuse', reason: 'plain-text table inside transactionDesc', trades: [] };
  if (!result) {
    const p = parseProse(td);
    if (p) { result = p; source = 'transactionDesc'; }
  }
  if (!result) {
    if (/\n\s*\d{1,2}\/\d{1,2}\/\d{2,4}\s{2,}[\d,]+/.test(td) || /(Trade|Transaction) Date[^\n]*\n/i.test(td)) return { status: 'refuse', reason: 'plain-text table inside transactionDesc', trades: [] };
    if (refs.length) return { status: 'refuse', reason: `referenced ${refs.map(r => r.kind + ' ' + r.id).join(', ')} not found as an HTML trade table (PDF, prior filing, or not a table)`, trades: [] };
    if (NONE.test(td) && !/\$\s?\d/.test(td) && !mentionsElsewhere) return { status: 'none', trades: [] };
    if (NONE.test(td) && !/\$\s?\d/.test(td)) return { status: 'refuse', reason: 'says none, except for transactions described elsewhere in the filing', trades: [] };
    return { status: 'refuse', reason: 'transactionDesc not understood', trades: [] };
  }
  if (result.refuse) return { status: 'refuse', reason: result.refuse, source, trades: [] };
  // ---------- sanity checks on the whole set ----------
  const { trades, excluded } = result;
  const anchor = [event, filed].filter(Boolean).sort()[0];
  const lo = new Date(Date.parse(anchor) - 75 * 864e5).toISOString().slice(0, 10);
  const hi = new Date(Date.parse(filed) + 1 * 864e5).toISOString().slice(0, 10);
  for (const t of trades) {
    if (t.date < lo || t.date > hi) return { status: 'refuse', reason: `trade date ${t.date} outside ${lo}..${hi}`, source, trades: [] };
    if (!Number.isInteger(t.shares) || t.shares === 0) return { status: 'refuse', reason: 'non-integer shares', source, trades: [] };
    if (owned && Math.abs(t.shares) > 1.5 * owned + 1) return { status: 'refuse', reason: `row of ${t.shares} shares exceeds 1.5x the stake`, source, trades: [] };
    if (!(t.price >= 0.01 && t.price < 100000)) return { status: 'refuse', reason: `price ${t.price} out of band`, source, trades: [] };
  }
  if (trades.length) {
    const ps = trades.map(t => t.price).sort((a, b) => a - b), med = ps[ps.length >> 1];
    const odd = trades.find(t => t.price > 3 * med || t.price < med / 3);
    if (odd) return { status: 'refuse', reason: `price ${odd.price} far from median ${med}`, source, trades: [] };
    // Same trade listed for two reporting persons (fund and its adviser) would double count.
    // Opposite-sign twins across persons are an internal transfer (Appaloosa's fund rebalancing): drop both.
    const seen = new Map();
    for (const t of trades) {
      const k = `${t.date}|${Math.abs(t.shares)}|${t.price}`, prev = seen.get(k);
      if (prev && prev.who !== t.who && t.who) {
        if (Math.sign(prev.shares) === Math.sign(t.shares)) return { status: 'refuse', reason: `same trade listed for ${prev.who} and ${t.who}`, source, trades: [] };
        prev.internal = t.internal = true;
      }
      seen.set(k, t);
    }
    for (const t of trades.filter(t => t.internal)) excluded.push({ ...t, why: 'transfer between reporting persons' });
    trades.splice(0, trades.length, ...trades.filter(t => !t.internal));
  }
  return { status: trades.length ? 'trades' : 'none', source, trades: trades.sort((a, b) => a.date.localeCompare(b.date)), excluded, window: [lo, hi] };
}
