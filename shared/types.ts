// All money is integer cents. Dates are "YYYY-MM-DD" strings (local calendar days).

export type Cents = number;
export type ISODate = string;

export type CategoryId =
  | "income" | "groceries" | "dining" | "transport" | "shopping" | "entertainment"
  | "bills" | "housing" | "health" | "travel" | "subscriptions" | "personal"
  | "education" | "gifts" | "fees" | "transfers" | "other";

export type AccountType = "checking" | "savings" | "cash" | "credit" | "loan" | "investment";

/** A figure that came from the bank or that the user typed. Missing = "Not known". */
export interface Sourced<T> { value: T; source: "bank" | "manual" }

export interface StatementInfo {
  statementBalance?: Sourced<Cents>;
  statementDate?: Sourced<ISODate>;
  dueDate?: Sourced<ISODate>;
  minimumPayment?: Sourced<Cents>;
  apr?: Sourced<number>; // percent, e.g. 24.99
}

export interface Account {
  id: string;
  name: string;
  type: AccountType;
  mask?: string;
  institution?: string;
  /**
   * Assets: what you have. Credit/loan: what you owe, as a positive number.
   * For "computed" accounts (manual/cash), this is the opening balance and
   * transactions are added on top.
   */
  balance: Cents;
  balanceMode: "reported" | "computed";
  available?: Cents;
  creditLimit?: Cents;
  spendable: boolean;
  source: "plaid" | "manual" | "demo";
  plaidAccountId?: string;
  itemId?: string;
  statement?: StatementInfo;
  plannedPayment?: Cents;
  balanceAsOf?: string;
  closed?: boolean;
}

export interface SplitPart { id: string; category: CategoryId; amount: Cents; label?: string }

export interface Txn {
  id: string;
  accountId: string;
  /** Bank id (Plaid transaction_id), CSV row hash, or undefined for manual. */
  externalId?: string;
  /** On a posted bank txn: the pending one it replaces. */
  pendingExternalId?: string;
  date: ISODate;
  /** Signed, from the account's point of view: negative = money out / new charge. */
  amount: Cents;
  rawName: string;
  pending: boolean;
  bankCategory?: string; // e.g. Plaid personal_finance_category.primary/detailed
  source: "plaid" | "csv" | "statement" | "manual" | "demo";
  /** Clean merchant name from the bank or the statement reader. */
  merchantName?: string;
  /** What the purchase was, in a few words (from the statement reader), e.g. "Music streaming subscription". */
  about?: string;
  /** Category the statement reader suggested. */
  suggestedCategory?: CategoryId;
  /** How often the statement reader thinks this repeats. */
  repeats?: Period;
  /** Set when a pending charge posted into this record. */
  postedFrom?: { amount: Cents; date: ISODate };
  removed?: boolean;
  // --- user choices (never overwritten by sync) ---
  userCategory?: CategoryId;
  userTransfer?: boolean;
  userMerchant?: string;
  note?: string;
  parts?: SplitPart[];
  receiptName?: string;
  createdAt?: string;
}

export interface CategoryRule { id: string; merchantKey: string; merchant: string; category: CategoryId; createdAt: string }

export interface Person { id: string; name: string }

export interface FriendSplit {
  id: string;
  txnId?: string;
  description: string;
  date: ISODate;
  total: Cents;
  mode: "equal" | "custom";
  /** Others' shares. My share = total − sum(shares). */
  shares: { personId: string; amount: Cents }[];
  createdAt: string;
}

export interface Repayment {
  id: string;
  personId: string;
  amount: Cents;
  date: ISODate;
  txnId?: string;
  allocations: { splitId: string; amount: Cents }[];
  createdAt: string;
}

export interface ExpectedRefund {
  id: string;
  txnId: string;
  amount: Cents;
  received: { txnId: string; amount: Cents }[];
  createdAt: string;
  closed?: boolean;
}

export type RecurringStatus = "detected" | "confirmed" | "dismissed";
export interface RecurringOverride {
  status?: RecurringStatus;
  name?: string;
  amount?: Cents; // lasting change
  dayShift?: number;
  skip?: ISODate[]; // expected dates to skip
  once?: Record<ISODate, Cents>; // one-off amount for a given expected date
}

export interface ManualRecurring {
  id: string;
  name: string;
  kind: "bill" | "income";
  amount: Cents; // positive
  period: Period;
  nextDate: ISODate;
  category: CategoryId;
}
export type Period = "weekly" | "biweekly" | "semimonthly" | "monthly" | "yearly";

export type AlertStatus = "reviewed" | "expected" | "check" | "both_valid";

export interface ChatMessage { role: "user" | "assistant"; content: string; at: string }
export interface Chat { id: string; title: string; createdAt: string; messages: ChatMessage[] }

export interface Settings {
  bufferCents: Cents;
  runwayTarget?: ISODate;
  lock: { enabled: boolean; delaySec: 0 | 60 | 300 };
  theme: "system" | "light" | "dark";
  /** Which card the home page opens on: "all" or an account id. */
  defaultCard?: string;
  /** Tutorials: whether the welcome tour was finished, which feature tips were seen, and whether tips are off. */
  tips?: { welcome?: boolean; seen?: string[]; off?: boolean };
  /** When the person agreed to AI features after seeing what's shared (the server requires it). */
  aiConsentAt?: string | null;
  /** When the person saw the bank-connection disclosure. */
  bankDisclosureAt?: string;
}

export interface ImportRecord { id: string; accountId: string; fileName: string; at: string; added: number; skipped: number }

export interface AppState {
  schema: 1;
  accounts: Account[];
  txns: Txn[];
  rules: CategoryRule[];
  people: Person[];
  splits: FriendSplit[];
  repayments: Repayment[];
  refunds: ExpectedRefund[];
  budgets: Partial<Record<CategoryId, Cents>>;
  recurring: Record<string, RecurringOverride>;
  manualRecurring: ManualRecurring[];
  alertStates: Record<string, AlertStatus>;
  mutedMerchants: string[];
  reviewed: Record<string, true>;
  settings: Settings;
  chats: Chat[];
  imports: ImportRecord[];
}

export function emptyState(): AppState {
  return {
    schema: 1, accounts: [], txns: [], rules: [], people: [], splits: [], repayments: [],
    refunds: [], budgets: {}, recurring: {}, manualRecurring: [], alertStates: {},
    mutedMerchants: [], reviewed: {},
    settings: { bufferCents: 10000, lock: { enabled: false, delaySec: 60 }, theme: "system" },
    chats: [], imports: [],
  };
}
