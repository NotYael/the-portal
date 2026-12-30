/**
 * Sends email through Resend's REST API to `to`. Server only, so the key and
 * addresses never reach the browser.
 */
import { DIGEST_FROM } from "./addresses";

const TIMEOUT_MS = 15_000;

export type SendResult = { ok: true; id: string; to: string } | { ok: false; error: string };

export type EmailMessage = { subject: string; html: string; text: string };

export async function sendEmail(
  message: EmailMessage,
  // `to` has no default on purpose: a missing address must fail, never fall back to the owner's inbox.
  { apiKey = process.env.RESEND_API_KEY, to }: { apiKey?: string; to: string | undefined },
): Promise<SendResult> {
  if (!apiKey) return { ok: false, error: "RESEND_API_KEY isn’t set." };
  if (!to) return { ok: false, error: "No address to send to (for the owner, set DIGEST_TO_EMAIL)." };
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({ from: DIGEST_FROM, to: [to], ...message }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = (await res.json().catch(() => null)) as { id?: string; message?: string } | null;
    if (!res.ok || !body?.id) return { ok: false, error: body?.message ?? `Resend answered HTTP ${res.status}.` };
    return { ok: true, id: body.id, to };
  } catch (error) {
    const timedOut = error instanceof DOMException && error.name === "TimeoutError";
    return { ok: false, error: timedOut ? "Resend didn’t answer in time." : "Couldn’t reach Resend." };
  }
}
