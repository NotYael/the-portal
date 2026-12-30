import { describe, expect, it } from "vitest";
import { signUpError } from "./signup-error";

describe("signUpError", () => {
  it.each([
    ["unexpected_failure", 500, "Database error saving new user", "don’t match an open invite"],
    [undefined, 500, "Database error saving new user", "don’t match an open invite"],
    ["user_already_exists", 422, "User already registered", "already has an account"],
    ["signup_disabled", 422, "Signups not allowed for this instance", "isn’t open right now"],
    ["email_address_not_authorized", 400, "Email address not authorized", "confirmation email"],
    ["over_request_rate_limit", 429, "Too many requests", "Too many attempts"],
    ["unexpected_failure", 502, "Bad gateway", "Try again in a moment"],
  ])("%s / %s → %s", (code, status, message, expected) => {
    expect(signUpError(code, status, message)).toContain(expected);
  });

  it("passes Auth's weak-password advice through", () => {
    expect(signUpError("weak_password", 422, "Password should be at least 8 characters.")).toBe("Password should be at least 8 characters.");
  });
});
