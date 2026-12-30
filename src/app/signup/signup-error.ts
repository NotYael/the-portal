/** What went wrong, in words. A refused invite comes back as Auth's generic database error. */
export function signUpError(code: string | undefined, status: number | undefined, message: string): string {
  if (code === "user_already_exists" || code === "email_exists") return "That email already has an account. Log in instead.";
  if (code === "weak_password") return message;
  if (code === "signup_disabled" || code === "email_provider_disabled") return "Sign-up isn’t open right now. Ask the Portal’s owner.";
  if (code === "email_address_not_authorized") return "Couldn’t send your confirmation email. Ask the Portal’s owner to finish setting up sign-up.";
  if (status === 429) return "Too many attempts. Wait a minute and try again.";
  // The invite check raises inside the sign-up trigger, which Auth reports as a 500 "Database error saving new user".
  if (status === 500 && (code === "unexpected_failure" || message.includes("Database error"))) return "That email and invite code don’t match an open invite. Check both and try again.";
  return "Couldn’t create your account right now. Try again in a moment.";
}
