import { connection } from "next/server";
import { summarizeDigest, summarizeMoney } from "@/lib/ai/digest-ai";
import { parseTools } from "@/lib/access";
import { startOfWeek, todayInManila } from "@/lib/dates";
import { composeDigest, cronAuthorized, recipientFor, runWeeklyDigest, type Summarize, type SummarizeMoney } from "@/lib/digest-cron";
import { digestKind } from "@/lib/digest-kinds";
import { loadDigestSource } from "@/lib/digest-source";
import { CAN_EMAIL_OTHERS } from "@/lib/email/addresses";
import { sendEmail } from "@/lib/email/resend";
import { supabaseAdmin, type SupabaseAdmin } from "@/lib/supabase/admin";

export const maxDuration = 60;

/**
 * The Sunday digest, called by Vercel Cron (vercel.json: Sunday 12:00 UTC =
 * 8:00 PM Manila). Everyone whose tools give them a digest (lib/digest-kinds.ts)
 * gets theirs once per week: the owner (ALLOWED_USER_ID) the full one at
 * DIGEST_TO_EMAIL, others the money or jobs email at their account's address,
 * once NEXT_PUBLIC_DIGEST_FROM is on a verified domain. Each person's
 * digest_runs row is claimed before sending, and its one-send-per-week index
 * stops a second run. `?dryRun=1` builds every email (Gemini included) and
 * returns them without sending or logging.
 */
export async function GET(request: Request) {
  // Always run at request time, never prerendered.
  await connection();
  if (!cronAuthorized(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const owner = process.env.ALLOWED_USER_ID;
  const supabase = supabaseAdmin();
  if (!owner || !supabase) {
    return Response.json(
      { error: "Set ALLOWED_USER_ID, NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY." },
      { status: 500 },
    );
  }
  const { data: people, error } = await supabase.from("profiles").select("user_id, tools");
  if (error || !people) return Response.json({ error: "Couldn’t read the profiles." }, { status: 500 });

  const url = new URL(request.url);
  const dryRun = url.searchParams.get("dryRun") === "1";
  const today = todayInManila();
  const summarize: Summarize = async (digest, source) => (await summarizeDigest(digest, source.journalAiSummary)).digest;
  const moneySummary: SummarizeMoney = async (digest) => (await summarizeMoney(digest)).digest;

  // One person's failure never stops the others' emails.
  const settled = await Promise.allSettled(
    people.map(async ({ user_id: userId, tools }) => {
      const kind = digestKind(parseTools(tools));
      if (!kind) return { userId, status: "no-digest" };
      const accountEmail = userId !== owner && CAN_EMAIL_OTHERS ? await accountEmailOf(supabase, userId) : undefined;
      const to = recipientFor(userId, owner, { ownerEmail: process.env.DIGEST_TO_EMAIL, canEmailOthers: CAN_EMAIL_OTHERS, accountEmail });
      if ("skip" in to) return { userId, kind, status: to.failed ? "failed" : "skipped", reason: to.skip };
      const load = () => loadDigestSource(supabase, userId, today, kind);

      if (dryRun) {
        const source = await load();
        if (!source) return { userId, kind, status: "failed", error: "Couldn’t load this week’s data." };
        const message = await composeDigest(source, today, url.origin, { summarize, summarizeMoney: moneySummary });
        return message ? { userId, kind, to: to.address, subject: message.subject, text: message.text } : { userId, kind, status: "skipped" };
      }

      const result = await runWeeklyDigest(
        {
          async claim(weekStart) {
            // While sending, the row reads status 'sent' with no sent_at yet.
            const { data, error } = await supabase
              .from("digest_runs")
              .insert({ user_id: userId, week_start: weekStart, status: "sent" })
              .select("id")
              .single();
            if (error?.code === "23505") return "taken";
            if (error || !data) return { error: "Couldn’t record the send in digest_runs." };
            return { id: data.id };
          },
          load,
          summarize,
          summarizeMoney: moneySummary,
          send: (message) => sendEmail(message, { to: to.address }),
          async finish(id, outcome) {
            await supabase
              .from("digest_runs")
              .update(
                outcome.status === "sent"
                  ? { sent_at: new Date().toISOString(), resend_id: outcome.resendId }
                  : outcome.status === "skipped"
                    ? { status: "skipped" }
                    : { status: "failed", error: outcome.error.slice(0, 500) },
              )
              .eq("id", id);
          },
        },
        today,
        url.origin,
      );
      return { userId, kind, ...result };
    }),
  );
  const results = settled.map((r, i) =>
    r.status === "fulfilled" ? r.value : { userId: people[i].user_id, status: "failed", error: "Their digest crashed." },
  );
  // A wrong ALLOWED_USER_ID would otherwise just send the owner nothing and report success.
  if (!people.some((p) => p.user_id === owner)) {
    results.push({ userId: owner, status: "failed", error: "ALLOWED_USER_ID has no profile." });
  }

  const failed = results.some((r) => r.status === "failed");
  return Response.json({ dryRun, weekStart: startOfWeek(today), results }, { status: failed ? 500 : 200 });
}

/** The address on their Supabase Auth account; throws (a failed run) when Auth can't be asked. */
async function accountEmailOf(supabase: SupabaseAdmin, userId: string): Promise<string | null> {
  const { data, error } = await supabase.auth.admin.getUserById(userId);
  if (error) throw error;
  return data.user?.email ?? null;
}
