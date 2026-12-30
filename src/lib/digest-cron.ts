/**
 * The Sunday digest cron (docs/PORTAL_SPEC.md → Weekly digest and cron jobs):
 * build each person's email for this week from the database and send it once.
 * Which email is theirs follows their tools (lib/digest-kinds.ts). The route
 * (app/api/cron/weekly-digest) wires these steps to Supabase and Resend; here
 * they're plain functions so the order of claim → load → send → finish is tested.
 */
import { timingSafeEqual } from "node:crypto";
import type { PortalState } from "./data/portal-state";
import { startOfWeek } from "./dates";
import { buildDigest, type DigestData } from "./digest";
import { buildJobsDigest, buildMoneyDigest, type DigestKind, type MoneyDigest } from "./digest-kinds";
import { digestEmail, jobsEmail, moneyEmail } from "./email/digest-email";
import type { EmailMessage, SendResult } from "./email/resend";
import type { ISODate, Reminder } from "./types";

/** Vercel sends `Authorization: Bearer $CRON_SECRET` with every cron call. No secret set = nobody gets in. */
export function cronAuthorized(header: string | null, secret: string | undefined): boolean {
  if (!secret) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const got = Buffer.from(header ?? "");
  return got.length === expected.length && timingSafeEqual(got, expected);
}

export type Recipient = { address: string } | { skip: string; failed: boolean };

/**
 * Where someone's digest goes, or why it can't go yet. The owner's goes to
 * DIGEST_TO_EMAIL (missing = a failed run, so it shows in the cron log);
 * everyone else's only ever goes to their own account email, and only once
 * the sender can reach addresses other than the owner's.
 */
export function recipientFor(
  userId: string,
  owner: string,
  { ownerEmail, canEmailOthers, accountEmail }: { ownerEmail?: string; canEmailOthers: boolean; accountEmail?: string | null },
): Recipient {
  if (userId === owner) return ownerEmail ? { address: ownerEmail } : { skip: "DIGEST_TO_EMAIL isn’t set.", failed: true };
  if (!canEmailOthers) {
    return { skip: "Resend only delivers to your own address until NEXT_PUBLIC_DIGEST_FROM is on a verified domain.", failed: false };
  }
  return accountEmail ? { address: accountEmail } : { skip: "This account has no email address.", failed: false };
}

/** One person's data for their digest, read from the database. */
export interface DigestSource {
  kind: DigestKind;
  state: PortalState;
  reminders: Reminder[];
  /** Journal setting: may Gemini tidy the Win and Target entries? Off by default. */
  journalAiSummary: boolean;
  /** When their last sent digest started (a timestamp): the jobs email lists what was found after it. */
  jobsSince: string;
}

export type Summarize = (digest: DigestData, source: DigestSource) => Promise<DigestData>;
export type SummarizeMoney = (digest: MoneyDigest) => Promise<MoneyDigest>;

export type Claim = { id: string } | "taken" | { error: string };
export type Outcome = { status: "sent"; resendId: string } | { status: "failed"; error: string } | { status: "skipped" };

export interface DigestCronSteps {
  /**
   * Reserves this week's send before anything goes out, so two runs can't both
   * send: "taken" when the week was already sent (or is being sent right now).
   */
  claim(weekStart: ISODate): Promise<Claim>;
  load(): Promise<DigestSource | null>;
  /** Gemini's subject and note for the full digest (lib/ai/digest-ai.ts); if it fails, the template goes out. */
  summarize: Summarize;
  /** The same for the money email, from its totals only. */
  summarizeMoney: SummarizeMoney;
  send(message: EmailMessage): Promise<SendResult>;
  /** Records how it went; a failed send frees the week, so the next run can try again. */
  finish(id: string, outcome: Outcome): Promise<void>;
}

export type DigestCronResult =
  | { status: "sent"; weekStart: ISODate; resendId: string }
  | { status: "already-sent"; weekStart: ISODate }
  | { status: "skipped"; weekStart: ISODate }
  | { status: "failed"; weekStart: ISODate; error: string };

/**
 * The email for `source.kind`, or null when there's nothing to send: the
 * money digest respects Expenses → Settings → "Include in digest". The full
 * and money digests go through Gemini (template if it fails); the jobs list doesn't.
 */
export async function composeDigest(
  source: DigestSource,
  today: ISODate,
  appUrl: string,
  ai: Pick<DigestCronSteps, "summarize" | "summarizeMoney">,
): Promise<EmailMessage | null> {
  if (source.kind === "money") {
    if (!source.state.settings.include_in_digest) return null;
    const draft = buildMoneyDigest(source.state, today);
    return moneyEmail(await ai.summarizeMoney(draft).catch(() => draft), appUrl);
  }
  if (source.kind === "jobs") {
    return jobsEmail(buildJobsDigest(source.state.profile.name, source.state.jobs, source.jobsSince, today), appUrl);
  }
  const draft = buildDigest(source.state, today, source.reminders);
  const digest = await ai.summarize(draft, source).catch(() => draft);
  return digestEmail(digest, appUrl);
}

/** One person's digest for the week (Monday to Sunday, Manila) that `today` falls in. */
export async function runWeeklyDigest(steps: DigestCronSteps, today: ISODate, appUrl: string): Promise<DigestCronResult> {
  const weekStart = startOfWeek(today);
  const claim = await steps.claim(weekStart);
  if (claim === "taken") return { status: "already-sent", weekStart };
  if ("error" in claim) return { status: "failed", weekStart, error: claim.error };

  const fail = async (error: string): Promise<DigestCronResult> => {
    await steps.finish(claim.id, { status: "failed", error });
    return { status: "failed", weekStart, error };
  };
  try {
    const source = await steps.load();
    if (!source) return await fail("Couldn’t load this week’s data.");
    const message = await composeDigest(source, today, appUrl, steps);
    if (!message) {
      await steps.finish(claim.id, { status: "skipped" });
      return { status: "skipped", weekStart };
    }
    const sent = await steps.send(message);
    if (!sent.ok) return await fail(sent.error);
    await steps.finish(claim.id, { status: "sent", resendId: sent.id });
    return { status: "sent", weekStart, resendId: sent.id };
  } catch {
    return await fail("The digest crashed before it was sent.");
  }
}
