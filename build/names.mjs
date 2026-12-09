// Display names for filers and securities. SEC and OpenFIGI write names in capitals ("PRICE T ROWE ASSOCIATES
// INC /MD/", "SK HYNIX INC-ADR"); this turns them into readable mixed case and drops EDGAR's state suffixes.
const SMALL = new Set(['of', 'and', 'the', 'for', 'in', 'on', 'at', 'de', 'du', 'la', 'le', 'by']);
// Kept in capitals wherever they appear, including after a hyphen ("INC-ADR").
const KEEP = new Set(['LLC', 'LP', 'L.P.', 'LLP', 'PLC', 'NV', 'N.V.', 'SA', 'S.A.', 'AG', 'SE', 'ETF', 'ETN', 'REIT', 'USA', 'US', 'U.S.', 'UK', 'NY', 'II', 'III', 'IV', 'VI', 'VII', 'AB', 'ASA', 'ADR', 'ADS', 'AI', 'NYSE', 'SPDR', 'IBM', 'AT&T', 'UBS', 'BNY', 'AMD', 'AIG', 'AES', 'EOG', 'ASML', 'NVIDIA', 'ESG', 'IAC', 'UPS', 'NASDAQ', 'MSCI', 'ETFS', 'S&P', 'NA', 'N.A.', 'AXA', 'ING', 'ABN', 'AMRO', 'ICE', 'DBX', 'SEI', 'UMB', 'USAA', 'TIAA', 'CREF', 'DWS', 'GQG', 'AQR', 'D.E.']);
// Abbreviations without a vowel that are words, not initials: these stay "Ltd", not "LTD".
const WORDS = new Set(['ST', 'LTD', 'MGMT', 'MGT', 'GRP', 'HLDGS', 'HLDG', 'JR', 'SR', 'SVCS', 'SVC', 'CTR', 'DR', 'MFG', 'MKT', 'MKTS', 'TR', 'PFD', 'WT', 'WTS', 'CL', 'CV', 'SH', 'SHS', 'BK', 'FD', 'FDS', 'PL', 'MR', 'MRS', 'MS', 'PT', 'TWN', 'CNTY', 'BLVD', 'NT', 'NTS', 'DBT', 'SBRDNTD', 'SCTY', 'GTD', 'FLTG', 'RT', 'RTS', 'PRF', 'SPN', 'BHD', 'GMBH', 'CPTL', 'DVLPMNT', 'INVSTMNT', 'MNGMNT', 'TCHNLGS', 'INTL']);
// Brand spellings a capitalizer cannot guess.
const BRANDS = new Map(['JPMorgan', 'BlackRock', 'PayPal', 'AppLovin', 'CrowdStrike', 'iShares', 'VanEck', 'ProShares', 'WisdomTree', 'NextEra', 'DoorDash', 'GoDaddy', 'SoFi', 'MercadoLibre', 'ServiceNow', 'FedEx', 'HubSpot', 'DraftKings', 'MongoDB', 'GlobalFoundries', 'CoStar', 'AbbVie', 'ExxonMobil', 'BlackBerry', 'MicroStrategy', 'YouTube', 'LinkedIn', 'iRobot', 'eBay', 'PepsiCo', 'ConocoPhillips', 'OneMain', 'CarMax', 'AutoZone', 'DexCom', 'IonQ', 'GameStop', 'PriceSmart', 'BioNTech', 'FactSet', 'TransDigm', 'DuPont', 'DigitalOcean', 'SolarEdge', 'StoneX', 'BrightSphere', 'LendingClub', 'NuScale', 'NetApp', 'RenaissanceRe', 'ProFrac', 'WillScot', 'OppFi', 'CleanSpark', 'TeraWulf', 'GraniteShares', 'AllianceBernstein'].map(b => [b.toUpperCase(), b]));
const VOWEL = /[AEIOUY]/;

function casedPart(part) {
  if (!part) return part;
  const upper = part.toUpperCase();
  if (KEEP.has(upper)) return upper;
  if (BRANDS.has(upper)) return BRANDS.get(upper);
  if (/^\d+[A-Z]{1,2}$/.test(upper) && !/^\d+(ST|ND|RD|TH)$/.test(upper)) return upper; // '4D', '3M', not '1st'
  const letters = upper.replace(/[^A-Z]/g, '');
  // Initials: two to four letters with no vowel ("SK", "FMR", "KKR", "PNC"), unless the abbreviation is a word.
  if (letters.length >= 2 && letters.length <= 4 && letters === upper.replace(/[.&]/g, '') && !VOWEL.test(letters) && !WORDS.has(upper.replace(/\./g, ''))) return upper;
  const lower = part.toLowerCase();
  if (/^mc[a-z]{3,}/.test(lower)) return 'Mc' + lower[2].toUpperCase() + lower.slice(3);
  // After an apostrophe only when a name follows (O'Reilly), not a possessive (Moody's).
  return lower.replace(/(^|[(&.])([a-z])/g, (_, p, c) => p + c.toUpperCase()).replace(/'([a-z])(?=[a-z])/g, (_, c) => "'" + c.toUpperCase());
}

/** 'PRICE T ROWE ASSOCIATES INC /MD/' → 'Price T Rowe Associates Inc'; mixed-case names are the filer's own and stay. */
export function displayName(name) {
  // Some filers' tables carry HTML entities ('KULICKE &amp; SOFFA'); the page escapes names itself.
  let text = String(name ?? '').replace(/&(amp|lt|gt|quot|apos|#39);/gi, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'" })[e.toLowerCase()]).replace(/\s+/g, ' ').trim();
  // EDGAR's state of incorporation or a "THE" moved to the end: 'BANK OF AMERICA CORP /DE/', 'COCA-COLA CO/THE',
  // or a stray closing slash ('HARTLINE INVESTMENT CORP/').
  for (let before = ''; before !== text;) { before = text; text = text.replace(/\s*\/(?:[A-Z]{2}|THE|ADV|NEW|CAN|FI|NY)\/?$/i, '').replace(/\s*\/+$/, '').trim(); }
  if (/[a-z]/.test(text)) return text;
  const words = text.split(' ');
  return words.map((word, n) => {
    const lower = word.toLowerCase();
    // Small words stay lower inside a name, not at its end, where SEC's 28-character cut leaves 'IN' for 'INC'.
    if (n && n < words.length - 1 && SMALL.has(lower)) return lower;
    return word.split(/([-/])/).map((part, k) => k % 2 ? part : casedPart(part)).join('');
  }).join(' ');
}
