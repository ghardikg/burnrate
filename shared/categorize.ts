import type { CategoryId, CategoryRule, Txn, Account } from "./types";
import { merchantKey } from "./merchant";

export interface CategoryGuess { category: CategoryId; source: "user" | "rule" | "transfer" | "bank" | "statement" | "merchant" | "keyword" | "default"; confidence: number; reason: string }

const MERCHANT_CATS: Record<string, CategoryId> = {
  amazon: "shopping", target: "shopping", walmart: "shopping", costco: "groceries",
  "uber eats": "dining", doordash: "dining", grubhub: "dining", starbucks: "dining", chipotle: "dining", "mcdonald s": "dining",
  uber: "transport", lyft: "transport", shell: "transport", chevron: "transport",
  spotify: "subscriptions", netflix: "subscriptions", hulu: "subscriptions", "disney": "subscriptions", adobe: "subscriptions", "apple icloud": "subscriptions",
  "planet fitness": "subscriptions", chegg: "education", steam: "entertainment", airbnb: "travel",
  "trader joe s": "groceries", "whole foods": "groceries", safeway: "groceries", kroger: "groceries", aldi: "groceries",
  cvs: "health", walgreens: "health", "t mobile": "bills", verizon: "bills", xfinity: "bills",
};

const KEYWORDS: [RegExp, CategoryId, string][] = [
  [/\b(PAYROLL|DIRECT DEP|DIR DEP|SALARY|WAGES|PAYCHECK)\b/i, "income", "looks like a paycheck"],
  [/\b(INTEREST (PAID|PAYMENT|EARNED)|INT EARNED|DIVIDEND|DIV PAYMENT)\b/i, "income", "bank interest or dividend"],
  [/\b(INTEREST CHARGE|FINANCE CHARGE|LATE FEE|OVERDRAFT|ANNUAL FEE|SERVICE FEE|ATM FEE|FOREIGN TRANSACTION FEE)\b/i, "fees", "bank fee or interest charge"],
  [/\b(RENT|APARTMENTS?|PROPERTY MGMT|PROPERTIES|LEASING|LANDLORD)\b/i, "housing", "mentions rent or a landlord"],
  [/\b(ELECTRIC|POWER|ENERGY|GAS CO|WATER|UTILIT|INTERNET|WIFI|COMCAST|SPECTRUM|WIRELESS|MOBILE)\b/i, "bills", "a utility or phone bill"],
  [/\b(GROCER|MARKET|FOODS?\b|SUPERMARKET|FRESH)\b/i, "groceries", "a grocery store"],
  [/\b(PIZZA|CAFE|COFFEE|RESTAURANT|GRILL|BAR\b|PUB|TACO|BURGER|SUSHI|DINER|KITCHEN|BAKERY|BOBA|TEA\b|THAI|PHO|RAMEN|BBQ|WINGS|DELI|EATERY|BISTRO|BREW)/i, "dining", "a restaurant or cafe"],
  [/\b(PARKING|TRANSIT|METRO|MTA|BART|GAS STATION|FUEL|EXXON|MOBIL|BP\b|TOLL|AMTRAK|GREYHOUND|BIKE|SCOOTER)\b/i, "transport", "transport or gas"],
  [/\b(AIRLINE|AIRWAYS|DELTA|UNITED|SOUTHWEST|JETBLUE|HOTEL|MOTEL|EXPEDIA|BOOKING)\b/i, "travel", "travel"],
  [/\b(PHARMACY|CLINIC|HEALTH|MEDICAL|DENTAL|DOCTOR|HOSPITAL|RX)\b/i, "health", "health care"],
  [/\b(SALON|BARBER|SPA|NAILS|COSMETICS?|SEPHORA|ULTA|LAUNDR\w*|DRY CLEAN\w*)\b/i, "personal", "personal care"],
  [/\b(SNEAKERS?|SHOES?|APPAREL|CLOTHING|OUTLET|MALL|BOUTIQUE|HARDWARE|ELECTRONICS|DEPOT)\b/i, "shopping", "a store"],
  [/\b(TUITION|UNIVERSITY|COLLEGE|BOOKSTORE|TEXTBOOK|COURSERA|UDEMY)\b/i, "education", "school or books"],
  [/\b(CINEMAS?|THEATERS?|THEATRES?|MOVIES?|TICKETS?|CONCERTS?|GAMES?|BOWLING|MUSEUMS?)\b/i, "entertainment", "entertainment"],
  [/\b(DONATION|CHARITY|GOFUNDME|FOUNDATION|GIFT)\b/i, "gifts", "a gift or donation"],
  [/\b(SUBSCRIPTION|MEMBERSHIP|MONTHLY PLAN)\b/i, "subscriptions", "a subscription"],
];

// Plaid personal_finance_category.primary -> ours
const BANK_MAP: Record<string, CategoryId> = {
  INCOME: "income", TRANSFER_IN: "transfers", TRANSFER_OUT: "transfers", LOAN_PAYMENTS: "transfers",
  BANK_FEES: "fees", ENTERTAINMENT: "entertainment", FOOD_AND_DRINK: "dining", GENERAL_MERCHANDISE: "shopping",
  HOME_IMPROVEMENT: "shopping", MEDICAL: "health", PERSONAL_CARE: "personal", GENERAL_SERVICES: "other",
  GOVERNMENT_AND_NON_PROFIT: "gifts", TRANSPORTATION: "transport", TRAVEL: "travel", RENT_AND_UTILITIES: "bills",
};
const BANK_DETAIL: Record<string, CategoryId> = {
  FOOD_AND_DRINK_GROCERIES: "groceries", RENT_AND_UTILITIES_RENT: "housing", INCOME_INTEREST_EARNED: "income",
  INCOME_DIVIDENDS: "income", GENERAL_SERVICES_EDUCATION: "education", ENTERTAINMENT_TV_AND_MOVIES: "subscriptions",
  ENTERTAINMENT_MUSIC_AND_AUDIO: "subscriptions", BANK_FEES_INTEREST_CHARGE: "fees",
};

export function isInterestOrDividend(t: Txn): boolean {
  return /\b(INTEREST (PAID|PAYMENT|EARNED)|INT EARNED|DIVIDEND|DIV PAYMENT)\b/i.test(t.rawName) || /INCOME_(INTEREST|DIVIDENDS)/.test(t.bankCategory ?? "");
}

/** Category of a transaction before transfer logic. `user` choices always win. */
export function guessCategory(t: Txn, merchant: string, rulesByKey: Map<string, CategoryRule>, account?: Account): CategoryGuess {
  if (t.userCategory) return { category: t.userCategory, source: "user", confidence: 1, reason: "You picked this category yourself, so BurnRate will never change it." };
  const key = merchantKey(merchant);
  const rule = rulesByKey.get(key);
  if (rule) return { category: rule.category, source: "rule", confidence: 1, reason: `You told BurnRate to always put ${rule.merchant} in this category.` };
  if (isInterestOrDividend(t) && t.amount > 0) return { category: "income", source: "keyword", confidence: 0.95, reason: "Bank interest and dividends count as income." };
  for (const [re, cat, why] of KEYWORDS.slice(0, 3)) if (re.test(t.rawName)) return { category: cat, source: "keyword", confidence: 0.9, reason: `The bank description ${why.startsWith("a") || why.startsWith("bank") ? "looks like " + why : why}.` };
  if (t.suggestedCategory && t.suggestedCategory !== "transfers") return { category: t.suggestedCategory, source: "statement", confidence: 0.85, reason: t.about ? `BurnRate read your statement and this looks like: ${t.about}.` : "BurnRate picked this when it read your statement." };
  if (t.bankCategory) {
    const det = BANK_DETAIL[t.bankCategory] ?? BANK_MAP[Object.keys(BANK_MAP).filter((k) => t.bankCategory!.startsWith(k)).sort((a, b) => b.length - a.length)[0] ?? ""];
    if (det && det !== "transfers") return { category: det, source: "bank", confidence: 0.8, reason: "Your bank labelled this transaction." };
  }
  const known = MERCHANT_CATS[key] ?? (key.startsWith("disney") ? "subscriptions" : undefined);
  if (known) return { category: known, source: "merchant", confidence: 0.9, reason: `${merchant} is a merchant BurnRate knows.` };
  for (const [re, cat, why] of KEYWORDS.slice(3)) if (re.test(t.rawName) || re.test(merchant)) return { category: cat, source: "keyword", confidence: 0.7, reason: `The name suggests ${why}.` };
  if (t.amount > 0) {
    if (account?.type === "credit") return { category: "shopping", source: "default", confidence: 0.4, reason: "A credit on a card is usually a refund, but BurnRate couldn't tell which kind of purchase." };
    return { category: "income", source: "default", confidence: 0.5, reason: "Money came in and nothing else matched, so it's treated as income." };
  }
  return { category: "other", source: "default", confidence: 0.3, reason: "Nothing matched this merchant yet. Pick a category to teach BurnRate." };
}

export const TRANSFER_RE = /\b(TRANSFER|XFER|TFR|ONLINE PMT|AUTOPAY|AUTO PAY|PAYMENT THANK YOU|THANK YOU FOR YOUR PAYMENT|CREDIT CARD PAYMENT|CARD PAYMENT|EPAYMENT|E-PAYMENT|PAYMENT RECEIVED|MOBILE PAYMENT|TO SAVINGS|FROM SAVINGS|TO CHECKING|FROM CHECKING|INTERNAL)\b/i;

/** Plaid's detailed category as plain words: FOOD_AND_DRINK_COFFEE -> "Coffee". */
export function aboutFromBank(primary?: string | null, detailed?: string | null): string | undefined {
  if (!detailed) return undefined;
  let rest = primary && detailed.startsWith(primary + "_") ? detailed.slice(primary.length + 1) : detailed;
  if (/^OTHER/.test(rest) || !rest) rest = primary ?? "";
  const words = rest.toLowerCase().replace(/_/g, " ").replace(/\band\b/g, "&").trim();
  return words ? words[0].toUpperCase() + words.slice(1) : undefined;
}
