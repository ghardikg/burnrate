import type { CategoryId } from "./types";

export interface CategoryDef { id: CategoryId; name: string; color: string; icon: string; everyday: boolean }

// icon = lucide-react icon name (mapped in the UI)
export const CATEGORIES: CategoryDef[] = [
  { id: "income", name: "Income", color: "#04966A", icon: "Wallet", everyday: false },
  { id: "groceries", name: "Groceries", color: "#5B9A3C", icon: "ShoppingBasket", everyday: true },
  { id: "dining", name: "Dining & Drinks", color: "#E2725B", icon: "Utensils", everyday: true },
  { id: "transport", name: "Transport", color: "#3E7CB1", icon: "Bus", everyday: true },
  { id: "shopping", name: "Shopping", color: "#C2549B", icon: "ShoppingBag", everyday: true },
  { id: "entertainment", name: "Entertainment", color: "#8E5BD0", icon: "Ticket", everyday: true },
  { id: "bills", name: "Bills & Utilities", color: "#D49A1F", icon: "Zap", everyday: false },
  { id: "housing", name: "Housing", color: "#8A5A44", icon: "Home", everyday: false },
  { id: "health", name: "Health", color: "#D9455F", icon: "HeartPulse", everyday: true },
  { id: "travel", name: "Travel", color: "#1F9FB5", icon: "Plane", everyday: true },
  { id: "subscriptions", name: "Subscriptions", color: "#6C63C7", icon: "Repeat", everyday: false },
  { id: "personal", name: "Personal Care", color: "#E58BB0", icon: "Sparkles", everyday: true },
  { id: "education", name: "Education", color: "#2F8F83", icon: "GraduationCap", everyday: true },
  { id: "gifts", name: "Gifts & Donations", color: "#E0843C", icon: "Gift", everyday: true },
  { id: "fees", name: "Fees & Interest", color: "#9B4A3A", icon: "Percent", everyday: true },
  { id: "transfers", name: "Transfers", color: "#7A8A99", icon: "ArrowLeftRight", everyday: false },
  { id: "other", name: "Other", color: "#9C8F84", icon: "CircleDashed", everyday: true },
];
export const CAT: Record<CategoryId, CategoryDef> = Object.fromEntries(CATEGORIES.map((c) => [c.id, c])) as Record<CategoryId, CategoryDef>;
export const SPENDING_CATEGORIES = CATEGORIES.filter((c) => c.id !== "income" && c.id !== "transfers");
/** Burn rate excludes rent, bills and subscriptions. */
export function isEveryday(c: CategoryId): boolean { return CAT[c]?.everyday ?? true; }
