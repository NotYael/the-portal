import type { Metadata } from "next";
import Link from "next/link";
import { supabaseConfigured } from "@/lib/supabase/config";
import { AuthShell } from "../login/auth-shell";
import { SignupForm } from "./signup-form";

export const metadata: Metadata = { title: "Sign up" };

export default function SignupPage() {
  return (
    <AuthShell>
      {supabaseConfigured ? (
        <SignupForm />
      ) : (
        <p className="m-0 max-w-[400px] text-[15px] text-muted">
          Sign-up needs Supabase Auth. In demo mode any email and password <Link href="/login">log you in</Link>.
        </p>
      )}
    </AuthShell>
  );
}
