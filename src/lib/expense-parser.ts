/**
 * Rule-based quick-add parser — the deterministic fallback for
 * POST /api/expenses/parse (docs/PORTAL_SPEC.md → AI features → Parse).
 * Splits on commas and "and", takes the last number in each chunk as the
 * amount, and maps keywords to a category slug (default `other`).
 */
import { addDays } from "./dates";
import type { CategorySlug, ISODate } from "./types";

export interface ParsedExpense {
  description: string;
  amount: number;
  category_slug: CategorySlug;
  spent_on: ISODate;
  /** One of the account names the page sent, when the note names it. */
  paid_with: string | null;
}

export interface ParseResult {
  items: ParsedExpense[];
  source: "ai" | "rules";
}

export const MAX_PARSE_LENGTH = 500;

const KEYWORDS: [CategorySlug, RegExp][] = [
  ["transport", /\b(grab|angkas|joyride|jeep(ney)?|mrt|lrt|p2p|bus|taxi|tricycle|trike|pamasahe|gas|gasoline|petrol|parking|toll)\b/i],
  ["living", /\b(rent|upa|meralco|electric(ity)?|kuryente|water|tubig|internet|wifi|pldt|converge)\b/i],
  ["subs", /\b(spotify|netflix|youtube|disney|icloud|hosting|subscription|chatgpt|claude)\b/i],
  ["gifts", /\b(gifts?|regalo|pasalubong)\b/i],
  ["shopping", /\b(shopee|lazada|uniqlo|clothes|shoes|damit|sm store)\b/i],
  ["food", /\b(coffee|kape|lunch|dinner|breakfast|merienda|snacks?|groceries|grocery|puregold|jollibee|mcdo|starbucks|food|meal|kain|pagkain|milk ?tea)\b/i],
  ["leisure", /\b(movies?|cinema|games?|steam|concert|karaoke|bowling|gym)\b/i],
];

/**
 * The words that meant each payment method before accounts existed, so the
 * starter accounts (same names) still match them: "via BDO" → Bank.
 */
const ALIASES: Record<string, string[]> = {
  gcash: ["g-?cash"],
  card: ["(?:credit|debit)\\s+card"],
  bank: ["bank\\s+transfer", "bpi", "bdo", "metrobank", "unionbank"],
};

interface AccountPattern {
  name: string;
  regex: RegExp;
  /** The account's own name, not an alias: wins a tie. */
  exact: boolean;
}

const PREFIX = `(?:via|thru|through|using|sa|from)\\s+`;

/** Each account's name, plus the old words for the starter accounts. */
function accountPatterns(accounts: readonly string[]): AccountPattern[] {
  const word = (source: string, lead: string) => new RegExp(`(?<![\\p{L}\\p{N}])${lead}(?:${source})(?![\\p{L}\\p{N}])`, "iu");
  return accounts.flatMap((name) => {
    const escaped = name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
    // A name under 3 letters ("A") is too easy to hit by accident, so it needs "via A".
    const lead = name.trim().length < 3 ? PREFIX : `(?:${PREFIX})?`;
    const aliases = ALIASES[name.trim().toLowerCase()] ?? [];
    return [
      { name, regex: word(escaped, lead), exact: true },
      ...aliases.map((alias) => ({ name, regex: word(alias, `(?:${PREFIX})?`), exact: false })),
    ];
  });
}

/** The account the chunk names: the longest match wins ("credit card" over "card"), then an exact name over an alias. */
function findAccount(chunk: string, patterns: readonly AccountPattern[]): { name: string; regex: RegExp } | null {
  let best: { name: string; regex: RegExp; length: number; exact: boolean } | null = null;
  for (const p of patterns) {
    const length = p.regex.exec(chunk)?.[0].length ?? 0;
    if (length > 0 && (!best || length > best.length || (length === best.length && p.exact && !best.exact))) {
      best = { name: p.name, regex: p.regex, length, exact: p.exact };
    }
  }
  return best;
}

const DATE_WORDS: [number, RegExp][] = [
  [-1, /\b(kahapon|yesterday)\b/i],
  [0, /\b(ngayon|today)\b/i],
];

// A comma followed by exactly three digits is a thousands separator ("1,500").
const SPLIT = /\s*(?:,(?!\d{3}(?!\d))|;|\n|\band\b)\s*/i;
const AMOUNT = /(?:₱|php\s*)?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\s*(k)?\b/gi;

export function categorize(text: string): CategorySlug {
  for (const [slug, pattern] of KEYWORDS) if (pattern.test(text)) return slug;
  return "other";
}

/** `accounts` are the user's account names; a note that names one gets it as `paid_with`. */
export function parseExpensesWithRules(text: string, today: ISODate, accounts: readonly string[] = []): ParseResult {
  const items: ParsedExpense[] = [];
  const paymentPatterns = accountPatterns(accounts);
  for (const raw of text.slice(0, MAX_PARSE_LENGTH).split(SPLIT)) {
    let chunk = raw.trim();
    if (!chunk) continue;

    const matches = [...chunk.matchAll(AMOUNT)];
    const last = matches.at(-1);
    if (!last) continue; // never invent an amount
    const whole = Number(last[1].replace(/,/g, ""));
    const cents = last[2] ? Number(`0.${last[2]}`) : 0;
    const amount = (whole + cents) * (last[3] ? 1000 : 1);
    if (!(amount > 0)) continue;
    chunk = (chunk.slice(0, last.index) + chunk.slice(last.index! + last[0].length)).trim();

    const account = findAccount(chunk, paymentPatterns);
    const payment = account?.name ?? null;
    if (account) chunk = chunk.replace(account.regex, " ");

    let spentOn = today;
    for (const [offset, pattern] of DATE_WORDS) {
      if (pattern.test(chunk)) {
        spentOn = addDays(today, offset);
        chunk = chunk.replace(pattern, " ");
        break;
      }
    }

    const description = tidy(chunk) || "Expense";
    items.push({
      description,
      amount: Math.round(amount * 100) / 100,
      category_slug: categorize(raw),
      spent_on: spentOn,
      paid_with: payment,
    });
  }
  return { items, source: "rules" };
}

function tidy(text: string): string {
  const cleaned = text
    .replace(/\s+/g, " ")
    .replace(/^[\s\-–—:@]+|[\s\-–—:@]+$/g, "")
    .replace(/\s+(for|sa|ng|at|-|—)$/i, "")
    .trim()
    .slice(0, 200);
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}
