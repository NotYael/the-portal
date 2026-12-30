"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Field, TextInput } from "@/components/ui/field";
import { supabaseBrowser } from "@/lib/supabase/client";
import { signUpError } from "./signup-error";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD = 8;

type Errors = { name?: string; email?: string; code?: string; password?: string; form?: string };

/**
 * Invite-only sign-up. The database checks the email and code against
 * public.invites (supabase/migrations/*_invites.sql) and refuses the account
 * otherwise; here we only tidy the input and explain the answer.
 */
export function SignupForm() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const signUp = async () => {
    setPending(true);
    const { data, error } = await supabaseBrowser().auth.signUp({
      email: email.trim().toLowerCase(),
      password,
      options: { data: { full_name: name.trim(), invite_code: code.trim().toUpperCase() } },
    });
    // A full load on purpose, like the login: the portal then loads this user's profile and tools fresh.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    if (!error && data.session) return window.location.assign("/");
    setPending(false);
    if (!error) {
      // "Confirm email" is on in Supabase Auth: the account exists but needs the emailed link first.
      setNotice("Check your inbox for a confirmation link, then log in.");
      return;
    }
    setErrors({ form: signUpError(error.code, error.status, error.message) });
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const next: Errors = {};
    if (!name.trim()) next.name = "Enter your name.";
    if (!email.trim()) next.email = "Enter your email.";
    else if (!EMAIL.test(email.trim())) next.email = "That doesn’t look like an email address.";
    if (!code.trim()) next.code = "Enter the invite code you were given.";
    if (password.length < MIN_PASSWORD) next.password = `Use at least ${MIN_PASSWORD} characters.`;
    setErrors(next);
    setNotice(null);
    if (Object.keys(next).length === 0) void signUp();
  };

  return (
    <div className="flex w-full max-w-[400px] flex-col gap-6">
      <div>
        <h2 className="m-0 font-display text-[30px] font-bold tracking-[-0.02em]">Create your account</h2>
        <p className="mt-1.5 mb-0 text-[15px] text-muted">Use the email your invite was sent to, and its code.</p>
      </div>

      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
        <Field id="name" label="Name" error={errors.name}>
          <TextInput
            id="name"
            autoComplete="name"
            maxLength={80}
            value={name}
            onChange={(e) => setName(e.target.value)}
            invalid={!!errors.name}
            large
          />
        </Field>
        <Field id="email" label="Email" error={errors.email}>
          <TextInput
            id="email"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            invalid={!!errors.email}
            large
          />
        </Field>
        <Field id="code" label="Invite code" error={errors.code}>
          <TextInput
            id="code"
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="characters"
            maxLength={40}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            invalid={!!errors.code}
            className="font-mono uppercase"
            large
          />
        </Field>
        <Field id="password" label="Password" error={errors.password}>
          <TextInput
            id="password"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            invalid={!!errors.password}
            large
          />
        </Field>
        {errors.form ? (
          <p role="alert" className="m-0 rounded-[10px] bg-warn-soft px-3 py-2.5 text-[13px] text-warn-ink">
            {errors.form}
          </p>
        ) : null}
        <Button type="submit" variant="dark" size="lg" disabled={pending}>
          {pending ? "Creating your account…" : "Create account"}
        </Button>
        {notice ? (
          <p role="status" className="m-0 rounded-[10px] bg-accent-soft px-3 py-2.5 text-[13px] text-accent-ink">
            {notice}
          </p>
        ) : null}
      </form>

      <p className="m-0 text-[13px] text-muted">
        Already have an account? <Link href="/login">Log in</Link>
      </p>
    </div>
  );
}
