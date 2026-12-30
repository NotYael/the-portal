import { beforeEach, describe, expect, it, vi } from "vitest";

// What the signed-in Supabase client answers: the session's user id and their profiles row.
const db = vi.hoisted(() => ({ sub: null as string | null, profile: null as { tools: string[] } | null }));

vi.mock("../supabase/config", () => ({ supabaseConfigured: true }));
vi.mock("../supabase/server", () => ({
  supabaseServer: async () => ({
    auth: { getClaims: async () => ({ data: db.sub ? { claims: { sub: db.sub } } : null }) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: db.profile }) }) }) }),
  }),
}));

const { ownerOnly, requireUser } = await import("./guard");

describe("requireUser", () => {
  beforeEach(() => {
    db.sub = "user-1";
    db.profile = { tools: ["home", "expenses"] };
  });

  it("lets a user in when their profile has the tool", async () => {
    expect(await requireUser("expenses")).toEqual({ id: "user-1" });
  });

  it("is 401 without a session", async () => {
    db.sub = null;
    expect(((await requireUser("expenses")) as Response).status).toBe(401);
  });

  it("is 403 when the tool isn't theirs, or there's no profile", async () => {
    expect(((await requireUser("jobs")) as Response).status).toBe(403);
    db.profile = null;
    expect(((await requireUser("expenses")) as Response).status).toBe(403);
  });
});

describe("ownerOnly", () => {
  it("lets only the owner through", () => {
    expect(ownerOnly("owner", "owner")).toBeNull();
    expect(ownerOnly("someone-with-digest", "owner")?.status).toBe(403);
  });

  it("is 503 until ALLOWED_USER_ID is set", () => {
    expect(ownerOnly("owner", "")?.status).toBe(503);
  });
});
