/**
 * Who the weekly emails come from. Resend's shared sender (the default) only
 * delivers to the Resend account's own address; set NEXT_PUBLIC_DIGEST_FROM
 * to an address on a domain verified in Resend to email invited users too.
 */
export const DIGEST_FROM = process.env.NEXT_PUBLIC_DIGEST_FROM || "The Portal <onboarding@resend.dev>";

/** False while DIGEST_FROM is Resend's shared sender: then only the owner can get a digest. */
export const CAN_EMAIL_OTHERS = !DIGEST_FROM.includes("@resend.dev");
