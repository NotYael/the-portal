import { describe, expect, it, vi } from "vitest";
import { seedPortal } from "./data/seed";
import { cronAuthorized, recipientFor, runWeeklyDigest, type Claim, type DigestCronSteps } from "./digest-cron";

// Sunday 22 Nov 2026; its week starts Monday 16 Nov.
const SUNDAY = "2026-11-22";
const APP = "https://portal.example";

function steps(overrides: Partial<DigestCronSteps> = {}) {
  const finish = vi.fn<DigestCronSteps["finish"]>(async () => {});
  const send = vi.fn<DigestCronSteps["send"]>(async () => ({ ok: true, id: "re_123", to: "me@example.test" }));
  const all: DigestCronSteps = {
    claim: async (): Promise<Claim> => ({ id: "run-1" }),
    load: async () => ({ kind: "full", state: seedPortal(SUNDAY), reminders: [], journalAiSummary: false, jobsSince: "2026-11-15T12:00:00Z" }),
    summarize: async (digest) => digest,
    summarizeMoney: async (digest) => digest,
    send,
    finish,
    ...overrides,
  };
  return { all, finish, send };
}

describe("cronAuthorized", () => {
  it("accepts only the exact bearer secret", () => {
    expect(cronAuthorized("Bearer s3cret", "s3cret")).toBe(true);
    expect(cronAuthorized("Bearer wrong", "s3cret")).toBe(false);
    expect(cronAuthorized("s3cret", "s3cret")).toBe(false);
    expect(cronAuthorized(null, "s3cret")).toBe(false);
  });

  it("lets nobody in when CRON_SECRET isn't set", () => {
    expect(cronAuthorized("Bearer ", undefined)).toBe(false);
    expect(cronAuthorized("Bearer ", "")).toBe(false);
  });
});

describe("runWeeklyDigest", () => {
  it("claims the week, sends the digest and records the send", async () => {
    const claim = vi.fn<DigestCronSteps["claim"]>(async () => ({ id: "run-1" }));
    const { all, finish, send } = steps({ claim });
    const result = await runWeeklyDigest(all, SUNDAY, APP);

    expect(claim).toHaveBeenCalledWith("2026-11-16");
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0][0].subject).toMatch(/^Week \d+:/);
    expect(finish).toHaveBeenCalledWith("run-1", { status: "sent", resendId: "re_123" });
    expect(result).toEqual({ status: "sent", weekStart: "2026-11-16", resendId: "re_123" });
  });

  it("sends the summarized digest", async () => {
    const { all, send } = steps({ summarize: async (digest) => ({ ...digest, subject: "Week 47: written by Gemini" }) });
    await runWeeklyDigest(all, SUNDAY, APP);
    expect(send.mock.calls[0][0].subject).toBe("Week 47: written by Gemini");
  });

  it("sends the template digest when summarizing fails", async () => {
    const { all, send } = steps({
      summarize: async () => {
        throw new Error("gemini down");
      },
    });
    expect(await runWeeklyDigest(all, SUNDAY, APP)).toMatchObject({ status: "sent" });
    expect(send.mock.calls[0][0].subject).toMatch(/^Week \d+:/);
  });

  it("sends nothing when the week was already sent", async () => {
    const { all, finish, send } = steps({ claim: async () => "taken" });
    expect(await runWeeklyDigest(all, SUNDAY, APP)).toEqual({ status: "already-sent", weekStart: "2026-11-16" });
    expect(send).not.toHaveBeenCalled();
    expect(finish).not.toHaveBeenCalled();
  });

  it("marks the run failed (freeing the week) when Resend fails", async () => {
    const { all, finish } = steps({ send: async () => ({ ok: false, error: "Resend answered HTTP 500." }) });
    expect(await runWeeklyDigest(all, SUNDAY, APP)).toMatchObject({ status: "failed", error: "Resend answered HTTP 500." });
    expect(finish).toHaveBeenCalledWith("run-1", { status: "failed", error: "Resend answered HTTP 500." });
  });

  it("marks the run failed without sending when the data can't load", async () => {
    const { all, finish, send } = steps({ load: async () => null });
    expect(await runWeeklyDigest(all, SUNDAY, APP)).toMatchObject({ status: "failed" });
    expect(send).not.toHaveBeenCalled();
    expect(finish).toHaveBeenCalledWith("run-1", expect.objectContaining({ status: "failed" }));
  });

  it("still frees the week when a step throws", async () => {
    const { all, finish } = steps({
      load: async () => {
        throw new Error("network");
      },
    });
    expect(await runWeeklyDigest(all, SUNDAY, APP)).toMatchObject({ status: "failed" });
    expect(finish).toHaveBeenCalledWith("run-1", expect.objectContaining({ status: "failed" }));
  });

  it("doesn't send when the claim itself fails", async () => {
    const { all, send } = steps({ claim: async () => ({ error: "db down" }) });
    expect(await runWeeklyDigest(all, SUNDAY, APP)).toEqual({ status: "failed", weekStart: "2026-11-16", error: "db down" });
    expect(send).not.toHaveBeenCalled();
  });
});

describe("runWeeklyDigest for invited users", () => {
  const money = async () => ({ kind: "money" as const, state: seedPortal(SUNDAY), reminders: [], journalAiSummary: false, jobsSince: "2026-11-15T12:00:00Z" });

  it("sends the money email with Gemini's subject, never the full digest's summary", async () => {
    const summarize = vi.fn<DigestCronSteps["summarize"]>(async (d) => d);
    const { all, send } = steps({ summarize, summarizeMoney: async (d) => ({ ...d, subject: "Week 47: food took the most" }), load: money });
    expect(await runWeeklyDigest(all, SUNDAY, APP)).toMatchObject({ status: "sent" });
    expect(send.mock.calls[0][0].subject).toBe("Week 47: food took the most");
    expect(send.mock.calls[0][0].html).toContain("Where it went");
    expect(summarize).not.toHaveBeenCalled();
  });

  it("sends the template money email when Gemini fails", async () => {
    const { all, send } = steps({
      summarizeMoney: async () => {
        throw new Error("gemini down");
      },
      load: money,
    });
    expect(await runWeeklyDigest(all, SUNDAY, APP)).toMatchObject({ status: "sent" });
    expect(send.mock.calls[0][0].subject).toMatch(/^Week 47: ₱/);
  });

  it("skips the money email when Include in digest is off", async () => {
    const state = seedPortal(SUNDAY);
    const { all, send, finish } = steps({
      load: async () => ({
        kind: "money",
        state: { ...state, settings: { ...state.settings, include_in_digest: false } },
        reminders: [],
        journalAiSummary: false,
        jobsSince: "2026-11-15T12:00:00Z",
      }),
    });
    expect(await runWeeklyDigest(all, SUNDAY, APP)).toEqual({ status: "skipped", weekStart: "2026-11-16" });
    expect(send).not.toHaveBeenCalled();
    expect(finish).toHaveBeenCalledWith("run-1", { status: "skipped" });
  });

  it("sends the jobs list to a jobs-only user", async () => {
    const { all, send } = steps({
      load: async () => ({ kind: "jobs", state: seedPortal(SUNDAY), reminders: [], journalAiSummary: false, jobsSince: "2000-01-01T00:00:00Z" }),
    });
    expect(await runWeeklyDigest(all, SUNDAY, APP)).toMatchObject({ status: "sent" });
    expect(send.mock.calls[0][0].html).toContain("Found since your last digest");
  });
});

describe("recipientFor", () => {
  const ok = { ownerEmail: "owner@example.test", canEmailOthers: true, accountEmail: "sam@example.test" };

  it("sends the owner's to DIGEST_TO_EMAIL and fails loudly without it", () => {
    expect(recipientFor("owner", "owner", ok)).toEqual({ address: "owner@example.test" });
    expect(recipientFor("owner", "owner", { ...ok, ownerEmail: undefined })).toMatchObject({ failed: true });
  });

  it("sends an invitee's only to their own address, once the sender can reach it", () => {
    expect(recipientFor("sam", "owner", ok)).toEqual({ address: "sam@example.test" });
    expect(recipientFor("sam", "owner", { ...ok, canEmailOthers: false })).toMatchObject({ failed: false });
    expect(recipientFor("sam", "owner", { ...ok, accountEmail: null })).toMatchObject({ failed: false });
  });

  it("never gives an invitee the owner's inbox", () => {
    for (const accountEmail of [null, undefined, ""]) {
      expect(recipientFor("sam", "owner", { ...ok, accountEmail })).not.toHaveProperty("address");
    }
  });
});
