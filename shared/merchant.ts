// Turns messy bank text into a clean merchant name.
// "PURCHASE AUTHORIZED ON 12/03 TST* JOE'S PIZZA" -> "Joe's Pizza"

const KNOWN: [RegExp, string][] = [
  [/PAYMENT THANK YOU|THANK YOU FOR YOUR PAYMENT|PAYMENT RECEIVED/i, "Card payment received"],
  [/\b(TRANSFER|XFER)\b.*\bTO SAVINGS/i, "Transfer to Savings"],
  [/\b(TRANSFER|XFER)\b.*\bFROM SAVINGS/i, "Transfer from Savings"],
  [/\b(TRANSFER|XFER)\b.*\bTO CHECKING/i, "Transfer to Checking"],
  [/\b(TRANSFER|XFER)\b.*\bFROM CHECKING/i, "Transfer from Checking"],
  [/\bAMC\b/i, "AMC Theatres"],
  [/CARD AUTOPAY|CRD AUTOPAY|CREDIT CARD (AUTO)?PAY|CARD PAYMENT/i, "Credit card payment"],
  [/\bAMZN|AMAZON\b|AMAZON\.COM|PRIME VIDEO/i, "Amazon"],
  [/\bUBER\s*\*?\s*EATS|UBEREATS/i, "Uber Eats"],
  [/\bUBER\b/i, "Uber"],
  [/\bLYFT\b/i, "Lyft"],
  [/\bDOORDASH|\bDD \*DOORDASH/i, "DoorDash"],
  [/\bGRUBHUB/i, "Grubhub"],
  [/\bSPOTIFY/i, "Spotify"],
  [/\bNETFLIX/i, "Netflix"],
  [/\bHULU/i, "Hulu"],
  [/\bDISNEY ?PLUS|DISNEY\+/i, "Disney+"],
  [/\bADOBE/i, "Adobe"],
  [/APPLE\.COM\/BILL|\bICLOUD/i, "Apple iCloud"],
  [/\bSTARBUCKS|\bSBUX/i, "Starbucks"],
  [/\bCHIPOTLE/i, "Chipotle"],
  [/\bMCDONALD/i, "McDonald's"],
  [/\bTRADER JOE/i, "Trader Joe's"],
  [/\bWHOLEFDS|WHOLE FOODS/i, "Whole Foods"],
  [/\bTARGET\b/i, "Target"],
  [/\bWAL-?MART|WM SUPERCENTER/i, "Walmart"],
  [/\bCOSTCO/i, "Costco"],
  [/\bSAFEWAY/i, "Safeway"],
  [/\bKROGER/i, "Kroger"],
  [/\bALDI\b/i, "Aldi"],
  [/\bCVS\b/i, "CVS"],
  [/\bWALGREENS/i, "Walgreens"],
  [/\bSHELL\b/i, "Shell"],
  [/\bCHEVRON/i, "Chevron"],
  [/\bVENMO\b/i, "Venmo"],
  [/\bZELLE\b/i, "Zelle"],
  [/\bCASH ?APP|SQUARE CASH/i, "Cash App"],
  [/\bPAYPAL\b(?! \*)/i, "PayPal"],
  [/\bPLANET FITNESS/i, "Planet Fitness"],
  [/\bT-?MOBILE/i, "T-Mobile"],
  [/\bVERIZON/i, "Verizon"],
  [/\bCOMCAST|XFINITY/i, "Xfinity"],
  [/\bSTEAM(GAMES|POWERED)/i, "Steam"],
  [/\bAIRBNB/i, "Airbnb"],
  [/\bCHEGG/i, "Chegg"],
];

const PREFIXES = [
  /^(RECURRING )?(PURCHASE|PAYMENT|DEBIT CARD PURCHASE|POS PURCHASE|POS DEBIT|POS|CHECKCARD|CHECK CARD|DEBIT|CARD PURCHASE|PURCHASE AUTHORIZED|VISA PURCHASE)( AUTHORIZED)?( ON)?\s*(\d{1,2}\/\d{1,2}(\/\d{2,4})?)?\s*/i,
  /^(TST|SQ|SP|PY|PP|DD|IC|GOOGLE|PAYPAL|APL|EB|CKO|BT|FS|LS|SQU)\s?\*\s*/i,
  /^ACH (DEBIT|CREDIT|WITHDRAWAL|DEPOSIT)\s*/i,
  /^(ONLINE |MOBILE )?(TRANSFER|PMT|BILL PAY|BILLPAY)( TO| FROM)?\s*/i,
];

const STATES = "AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC";

function titleCase(s: string): string {
  const small = new Set(["and", "of", "the", "a", "&", "at", "in", "on"]);
  return s.toLowerCase().split(/\s+/).filter(Boolean).map((w, i) => {
    if (i > 0 && small.has(w)) return w;
    if (/^(llc|inc|usa|bbq|atm|tv|nyc|ihop|cvs|kfc)$/.test(w)) return w.toUpperCase();
    return w.replace(/^([^a-z]*)([a-z])/, (_, p, c) => p + c.toUpperCase());
  }).join(" ");
}

export function cleanMerchant(raw: string): string {
  let s = raw.trim().replace(/\s+/g, " ");
  for (const [re, name] of KNOWN) if (re.test(s)) return name;
  for (let pass = 0; pass < 3; pass++) for (const re of PREFIXES) s = s.replace(re, "");
  s = s
    .replace(/\b(CARD|ACCT|XX+)\s*\d{4}\b/gi, "")
    .replace(/\bX{2,}\d+/gi, "")
    .replace(/\b\d{1,2}\/\d{1,2}(\/\d{2,4})?\b/g, "")
    .replace(/#\s?\d+/g, "")
    .replace(/\b(ID|REF|CONF|TRACE)[:#]?\s*\w*\d\w*/gi, "")
    .replace(/\b\d{5,}\b/g, "")
    .replace(/\s+(PAYROLL|DIR DEP|DIRECT DEP(OSIT)?|BILL ?PAY(MENT)?|AUTO ?PAY( PAYMENT)?|ONLINE PMT|RETURN|REFUND|CREDIT)(\s|$).*$/i, " ")
    .replace(/\s+\d{3,}$/g, "")
    .replace(/\*\s*[A-Z0-9]{6,}\b/gi, "")
    .replace(new RegExp(`\\s+[A-Z][A-Za-z .]+\\s+(${STATES})(\\s+\\d{5})?$`), "")
    .replace(new RegExp(`\\s+(${STATES})$`), "")
    .replace(/\s+(www\.)?[a-z0-9-]+\.(com|net)\b.*$/i, "")
    .replace(/[*]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim()
    .replace(/[-,.:;]+$/, "")
    .trim();
  if (!s) s = raw.trim();
  return titleCase(s);
}

/** Stable key used for rules, recurring detection and alerts. */
export function merchantKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}
