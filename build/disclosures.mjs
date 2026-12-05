// Filings beyond the 13F for one manager: its Schedule 13D/13G stakes (5%+ of a company) and its funds' Form D
// capital raised, read from SEC's submissions API. Used for Leopold's page; any failure leaves the section out.
import { secText } from './sec.mjs';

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

/**
 * The latest Schedule 13D or 13G per company that the adviser filed: { issuer, cusip, shares, percent, asOf, filed,
 * form, url }, newest first. A 13D/13G names every company where the adviser's funds pass 5% of a class.
 */
export async function stakeFilings(adviserCik, since = '') {
  const latest = new Map();
  for (const f of await recent(adviserCik)) {
    if (!/^SCHEDULE 13[DG]/.test(f.form) || f.filed < since) continue;
    const xml = await secText(`${folder(adviserCik, f.accession)}primary_doc.xml`);
    if (!xml) continue;
    const cik = tag(xml, 'issuerCik') || tag(xml, 'issuerCIK');
    // Newest first, so the first filing per company is its latest. Filings by others about the adviser itself are skipped.
    if (!cik || latest.has(cik) || Number(cik) === Number(adviserCik)) continue;
    const cusip = tag(xml, 'issuerCusipNumber') || tag(xml, 'issuerCUSIP');
    // Each reporting person has its own cover row; the largest is the group's stake (a subsidiary may hold less).
    const shares = most(xml, ['aggregateAmountOwned', 'reportingPersonBeneficiallyOwnedAggregateNumberOfShares']);
    const percent = most(xml, ['percentOfClass', 'classPercent']);
    const asOf = usDate(tag(xml, 'dateOfEvent') || tag(xml, 'eventDateRequiresFilingThisStatement')) ?? f.filed;
    latest.set(cik, { issuer: tag(xml, 'issuerName'), cusip: cusip.toUpperCase(), shares, percent: percent == null ? null : percent / 100, asOf, filed: f.filed, form: f.form.replace('SCHEDULE ', ''), url: folder(adviserCik, f.accession) });
  }
  return [...latest.values()].sort((a, b) => b.asOf.localeCompare(a.asOf));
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
