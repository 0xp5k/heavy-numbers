// Filings beyond the 13F for one manager: its Schedule 13D/13G stakes (5%+ of a company), with the cost and the
// trades a 13D states, and its funds' Form D capital raised, read from SEC's submissions API. Any failure leaves the
// section out.
import { secText } from './sec.mjs';
import { statedCost, tradesOf } from './stakes13d.mjs';

const pad = cik => String(cik).padStart(10, '0');
const tag = (xml, name) => xml.match(new RegExp(`<(?:\\w+:)?${name}>([^<]*)</`, 'i'))?.[1]?.trim() ?? '';
const usDate = s => { const m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/); return m ? `${m[3]}-${m[1]}-${m[2]}` : null; };
const number = s => { const n = Number(String(s).replace(/,/g, '')); return Number.isFinite(n) ? n : null; };
/** The largest plain number among every <name> in the document, or null. */
const most = (xml, names) => {
  const all = names.flatMap(name => [...xml.matchAll(new RegExp(`<(?:\\w+:)?${name}>([^<]*)</`, 'gi'))].map(m => number(m[1].trim())));
  const ok = all.filter(n => n != null && n >= 0);
  return ok.length ? Math.max(...ok) : null;
};
const folder = (cik, accession) => `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replace(/-/g, '')}/`;

async function recent(cik) {
  const text = await secText(`https://data.sec.gov/submissions/CIK${pad(cik)}.json`);
  if (!text) return [];
  const r = JSON.parse(text).filings.recent;
  return r.form.map((form, n) => ({ form, accession: r.accessionNumber[n], filed: r.filingDate[n] }));
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
/**
 * The day a 13D's share count is for. A 13D is filed days after the event that triggers it and often counts the
 * shares on a later day, saying "as of the date hereof" or "as of the close of business on" a date: the latest such
 * day from the event to the filing, else the event's.
 */
function countedOn(xml, event, filed) {
  const said = ['commentContent', 'fundsSource', 'percentageOfClassSecurities'].flatMap(name => [...xml.matchAll(new RegExp(`<(?:\\w+:)?${name}>([^<]*)</`, 'gi'))].map(m => m[1])).join(' ').replace(/\s+/g, ' ');
  if (/as of the (?:date hereof|date of this|filing date)/i.test(said)) return filed;
  const days = [...said.matchAll(/as of (?:the close of business on )?([A-Z][a-z]+) (\d{1,2}), (\d{4})/g)].map(m => MONTHS.includes(m[1].toLowerCase()) ? `${m[3]}-${String(MONTHS.indexOf(m[1].toLowerCase()) + 1).padStart(2, '0')}-${m[2].padStart(2, '0')}` : '').filter(d => d > event && d <= filed).sort();
  return days.at(-1) ?? event;
}

/** A filing's exhibits from its full-text submission file: [{ type, desc, name, html }]. */
async function exhibits(cik, accession) {
  const text = await secText(`${folder(cik, accession)}${accession}.txt`, 120_000);
  const field = (doc, name) => doc.match(new RegExp(`<${name}>([^\\n]*)`))?.[1]?.trim() ?? '';
  return (text?.split('<DOCUMENT>').slice(1) ?? []).map(doc => ({ type: field(doc, 'TYPE'), desc: field(doc, 'DESCRIPTION'), name: field(doc, 'FILENAME'), html: doc.slice(doc.indexOf('<TEXT>') + 6) })).filter(d => /^EX-/i.test(d.type));
}

/**
 * Every Schedule 13D or 13G the adviser filed since a date, newest first: { company, issuer, cusip, shares, percent,
 * asOf, filed, form, url, accession, cost, trades }. A 13D/13G names every company where the adviser's funds pass 5%
 * of a class. `cost` is { dollars, shares, approx } when a 13D states what those shares cost, else null. `trades` is
 * { rows: [{ date, shares, price }], left } when it lists share trades of the 60 days before, else null; `left`
 * counts rows it lists that aren't market trades in the shares, such as swaps or transfers between its own funds.
 */
export async function stakeFilings(adviserCik, since = '') {
  const out = [];
  for (const f of await recent(adviserCik)) {
    if (!/^SCHEDULE 13[DG]/.test(f.form) || f.filed < since) continue;
    const xml = await secText(`${folder(adviserCik, f.accession)}primary_doc.xml`);
    if (!xml) continue;
    const company = tag(xml, 'issuerCik') || tag(xml, 'issuerCIK');
    // Filings by others about the adviser itself are skipped.
    if (!company || Number(company) === Number(adviserCik)) continue;
    const cusip = tag(xml, 'issuerCusipNumber') || tag(xml, 'issuerCUSIP');
    // Each reporting person has its own cover row; the largest is the group's stake (a subsidiary may hold less).
    const shares = most(xml, ['aggregateAmountOwned', 'reportingPersonBeneficiallyOwnedAggregateNumberOfShares']);
    const percent = most(xml, ['percentOfClass', 'classPercent']);
    const event = usDate(tag(xml, 'dateOfEvent') || tag(xml, 'eventDateRequiresFilingThisStatement')) ?? f.filed;
    const asOf = /13D/.test(f.form) ? countedOn(xml, event, f.filed) : event;
    let cost = null, trades = null;
    if (/13D/.test(f.form)) {
      // Cost and trades are extras: a filing that can't be read for them still shows its stake.
      try {
        const c = shares ? statedCost(xml, shares) : null;
        if (c?.dollars > 0 && c.shares > 0) cost = { dollars: c.dollars, shares: c.shares, approx: !!c.approx };
        const listed = /<(?:\w+:)?transactionDesc>[^<]*\b(?:Exhibit|Schedule(?! 13)|Annex|Appendix|Attachment)/i.test(xml);
        const t = tradesOf({ xml, docs: listed ? await exhibits(adviserCik, f.accession) : [], filed: f.filed });
        if (t.status === 'trades') trades = { rows: t.trades.map(({ date, shares, price }) => ({ date, shares, price })), left: t.excluded?.length ?? 0 };
      } catch { /* leave both out */ }
    }
    out.push({ company: Number(company), issuer: tag(xml, 'issuerName'), cusip: cusip.toUpperCase(), shares, percent: percent == null ? null : percent / 100, asOf, filed: f.filed, form: f.form.replace('SCHEDULE ', ''), url: folder(adviserCik, f.accession), accession: f.accession, cost, trades });
  }
  return out;
}

/** Each fund's latest Form D: { name, raised, investors, minimum, filed, url }. Raised counts money taken in since launch. */
export async function capitalRaised(fundCiks) {
  const out = [];
  for (const cik of fundCiks) {
    const f = (await recent(cik)).find(x => x.form === 'D' || x.form === 'D/A');
    if (!f) continue;
    const xml = await secText(`${folder(cik, f.accession)}primary_doc.xml`);
    if (!xml) continue;
    const raised = number(tag(xml, 'totalAmountSold'));
    if (raised == null) continue;
    out.push({ name: tag(xml, 'entityName'), raised, investors: number(tag(xml, 'totalNumberAlreadyInvested')), minimum: number(tag(xml, 'minimumInvestmentAccepted')), filed: f.filed, url: folder(cik, f.accession) });
  }
  return out;
}
