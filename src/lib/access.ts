/**
 * Which pages a user may open: profiles.tools, set from their invite at
 * sign-up (supabase/migrations/*_invites.sql). The owner has every tool.
 * Pages check this in the browser (components/shell/tool-gate.tsx); the API
 * routes check it again on the server (lib/api/guard.ts).
 */
export const TOOL_PAGES = [
  { tool: "home", href: "/", label: "Home" },
  { tool: "expenses", href: "/expenses", label: "Expenses" },
  { tool: "goals", href: "/goals", label: "Goals" },
  { tool: "jobs", href: "/jobs", label: "Job agent" },
  { tool: "journal", href: "/journal", label: "Journal" },
  { tool: "reminders", href: "/reminders", label: "Reminders" },
  { tool: "digest", href: "/digest", label: "Weekly digest" },
] as const;

export type Tool = (typeof TOOL_PAGES)[number]["tool"];

export const ALL_TOOLS: readonly Tool[] = TOOL_PAGES.map((p) => p.tool);

export function isActive(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

/** The tool a page belongs to, or null for a page outside the tools. */
export function toolForPath(pathname: string): Tool | null {
  return TOOL_PAGES.find((p) => isActive(pathname, p.href))?.tool ?? null;
}

/** Where someone lands: Home if they have it, else their first tool. */
export function landingFor(tools: readonly Tool[]): string {
  return TOOL_PAGES.find((p) => tools.includes(p.tool))?.href ?? "/";
}

/** The database's text[] narrowed to known tools (a check constraint already allows only these). */
export function parseTools(value: readonly string[]): Tool[] {
  return ALL_TOOLS.filter((t) => value.includes(t));
}
