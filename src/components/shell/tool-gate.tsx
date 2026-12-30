"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { landingFor, toolForPath } from "@/lib/access";
import { useProfile } from "@/lib/data/profile";
import { PageSkeleton } from "../ui/skeleton";

/**
 * Shows a page only if the user has its tool, otherwise sends them to their
 * landing page. This only hides pages: rows are still guarded by RLS and the
 * AI routes by requireUser(tool).
 */
export function ToolGate({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { profile, error } = useProfile();
  const tool = toolForPath(pathname);
  const allowed = profile !== null && (tool === null || profile.tools.includes(tool));

  useEffect(() => {
    if (profile && !allowed) router.replace(landingFor(profile.tools));
  }, [profile, allowed, router]);

  if (error) {
    return (
      <p role="alert" className="m-0 rounded-[12px] bg-warn-soft px-4 py-3 text-sm text-warn-ink">
        {error}
      </p>
    );
  }
  return allowed ? children : <PageSkeleton cards={3} />;
}
