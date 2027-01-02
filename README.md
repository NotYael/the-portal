# The Portal

A private workspace: expenses, goals, job agent, journal, reminders and a weekly digest behind one login. It's mine,
plus the few people I invite, each with only the tools I give them (see **Invited users**).

The full spec lives in [`docs/PORTAL_SPEC.md`](docs/PORTAL_SPEC.md). The visual reference is the
[mockup canvas](https://claude.ai/artifact/5Mnvh76Ko68MZ9zUHmGFP5).

## Status

Login, Expenses (expenses, categories, accounts, money moves, settings, budget history), Goals (with milestones and sub-goals), the Journal,
the Job agent, Reminders and the profile (name and tools) run on Supabase, and the expense AI features run on Gemini.
Without `.env.local` (see `.env.example`) the whole app runs in **demo mode**: any email and password sign in,
and every module shows demo data.

| Route | What works today |
|---|---|
| `/login` | Supabase email + password login (demo mode: any well-formed email + password, mock cookie). |
| `/signup` | Invite-only sign-up: name, email, invite code, password (see **Invited users**) |
| `/` | Home: greeting, 4 summary cards, this week's wins/targets, recent spending, top matches, goal progress |
| `/expenses` | Full Expenses module: Gemini quick add, insights and Ask (rule/template fallbacks), hide-amounts eye button (asks for your password both ways), quick add (rule-based parser), manual form, edit drawer, month tabs + year switcher (`?m=YYYY-MM`, `?y=YYYY`), 6 stat cards, budget alert, insights, all charts, advanced breakdown, year overview, settings with budget history |
| `/settings` | Money tracking on or off (each person decides for themselves), and your accounts: the wallets, banks and cards "Paid with" lists, each with a name and color, in the order you set with the arrows. With money tracking on, each account also gets a starting balance and the date it's from, and can be marked as allowed below zero (a credit card). Also: monthly deposits and transfers ("Every month"), and CSV downloads of your expenses, moves and accounts |
| `/goals` | Year tabs, check-in banner, goal cards with quarterly milestones and a sub-goal checklist (progress = sub-goals ticked ÷ total; all ticked = Done), new-goal form |
| `/jobs` | Real matches from the job-agent bot, its live status (active / late / stopped / failing), pipeline counts, filters, Best match or Newest order (Newest groups them by the day they were found), Dismiss / Save / Mark applied |
| `/journal` | Daily prompt, tags, link to goal, this week's entries, streak |
| `/reminders` | Reminders for weeks from now (one-off or every N days/weeks/months): add form with 3/6/10-week shortcuts, Overdue / Due this week / Coming up / Done, edit drawer, Done moves a repeating one to its next date. Sidebar badge and a Home card show what's due in the next 7 days; the digest lists the week ahead |
| `/digest` | Preview of this week's digest email, and **Send test** |
| `/api/cron/weekly-digest` | The Sunday 8:00 PM digest email (Vercel Cron, see below) |

**Money tracking** (turned on in `/settings`) renames Expenses to Money and adds a panel on top: your total, every
account's balance, **Add money** (a deposit), **Transfer** (e.g. BDO to Cash) and **Correct balance** (type what's
really in the account and the difference is logged as money in or out), and that month's moves, each of which you
can edit or delete. It also shows the month's money added, spent and net change, and the total at each of the last
six month ends. A transfer can carry a fee, which is logged as an expense. Monthly rules (salary on the 15th) post
themselves: `post_due_recurring_moves` runs when the page loads and before each weekly digest, and a paused rule
skips the months it missed. Home shows the total, and Ask about spending also sees balances and the month's moves.
Their weekly email lists every balance, flagging any below zero that shouldn't be; the digest never sends balances
to Gemini. A balance is the starting balance plus money in, minus transfers out and the expenses paid with that
account, counting only what's dated on or after the balance date (`src/lib/money.ts`). So adding BDO today with
₱10,000 doesn't subtract last month's spending, and a ₱5,000 deposit makes it ₱15,000. Accounts are archived, never
deleted, so old expenses keep their name.

To start over with fresh demo data, clear the site's `localStorage` (key `the-portal.mock-db.v1`).

**Hide amounts** (eye button on Expenses) shows every peso amount in the Portal as `*******` and locks editing,
so you can show the site to people. Turning it on or off asks for your account password, checked on the server
(`src/features/privacy/check-password.ts`). It's remembered per browser, and it only keeps amounts off the screen:
the data is still loaded in the page.

**AI** (`src/lib/ai/`, routes in `src/app/api/expenses/`): quick add (`parse`), insights and Ask call Gemini from the
server; the key never reaches the browser. `GEMINI_MODELS` is tried in order: a model that times out, is rate-limited,
missing, overloaded or returns JSON that fails validation hands over to the next, and all models share a 40 s budget
so each gets a turn. Quick add uses a shorter limit (12 s, at most 5 s per model) because the rule parser answers
instantly. Put the fastest reliable model first: on 19 Nov 2026 `gemini-3.5-flash-lite` parsed in ~1.2 s while the
others returned 503 "high demand" after up to 14 s, which made quick add take ~29 s. Requests ask for low thinking (answers in ~2–5 s instead of 10–15 s+). When every model fails,
quick add uses the rule parser, insights keep the template ones, and Ask says AI is unavailable. Only a signed-in
user with the Expenses tool can call the routes, 12 requests a minute each. Insights send aggregates only and are cached in
the browser per month until the numbers change; Ask sends the month's rows. While amounts are hidden, ₱ figures in AI
text are masked and Ask is off.

**Invited users** (`supabase/migrations/20261229132754_invites.sql`, `src/lib/access.ts`): sign-up is open in
Supabase Auth, but the sign-up trigger refuses any email that doesn't have an unused row in `public.invites` with a
matching code. To invite someone:

1. Supabase → Table Editor → `invites` → Insert row: their `email` (lowercase) and `tools`, for example
   `{home,expenses,goals,journal,reminders}` (everything but the job agent) or `{jobs}` (only the job agent). The
   tools are `home`, `expenses`, `goals`, `jobs`, `journal`, `reminders` and `digest`. `code` fills itself in.
2. Send them the `/signup` link and the `code`. Once they sign up, `used_at` is set and the code stops working.
   The trigger also refuses users added from the dashboard (Authentication → Users), since they carry no code.

Their tools are copied to `profiles.tools`, which they can't change. To change someone's tools later, edit their
`profiles` row (they see it after a reload). The sidebar, Home and the page gate (`src/components/shell/tool-gate.tsx`)
hide the other tools, and the AI routes check the tool again on the server. Each person's rows were already private
to them through RLS. Invitees get their own weekly email (see **Weekly digest cron**), but not the `/digest` page:
keep the `digest` tool for yourself, since **Send test** only emails `DIGEST_TO_EMAIL`. For an invited job seeker,
the job agent bot needs its own profile and run (see its README, `profiles/`).

Supabase Auth settings this needs (Authentication → Sign In / Providers): **Allow new users to sign up** on, and
**Confirm email** off. The built-in mailer only sends to the project's team members, so invitees would never get the
confirmation link. The invite code already shows they got the invite from me.

**Bot status** (`src/lib/agent-health.ts`): the job-agent logs every run to `agent_runs`. Measured from the last
scheduled run, more than 34 hours of silence (24 h + 10 h for GitHub's late starts) is "Missed a run" and more than
58 hours is "Stopped". A failed last run is "Last run failed", and a run that logged a warning (jobs Gemini couldn't
score) is "Ran with problems".

**Weekly digest cron** (`src/app/api/cron/weekly-digest/route.ts`, logic in `src/lib/digest-cron.ts`, tested):
`vercel.json` calls it every Sunday at 12:00 UTC (8:00 PM Manila; Hobby may fire any time in that hour). It only
answers `Authorization: Bearer $CRON_SECRET` and reads each person's data with the secret key
(`src/lib/digest-source.ts`). Their tools decide which email they get (`src/lib/digest-kinds.ts`):

| Who | Email | Goes to |
|---|---|---|
| Has `digest` (me) | The same digest as `/digest` | `DIGEST_TO_EMAIL` |
| Has `expenses`, no `digest` | Money: this week's spend vs last week, spend by category, the 3 biggest expenses, the month so far against the budget with the pace, and categories over budget, with a Gemini-written subject and summary. Skipped when their Expenses → Settings → Include in digest is off | Their account email |
| Only `jobs` | Every job the bot found since their last digest (up to 40, best match first) with its match % and reason | Their account email |

Gemini writes the money email's subject and summary the way it writes mine, from totals only
(`summarizeMoney` in `src/lib/ai/digest-ai.ts`): the week, each category's total, the month against the budget, and
the biggest expenses as category and amount, never what they were for. If Gemini isn't available, the template
version goes out. The jobs email never uses Gemini: each job already has the match % and reason the bot's Gemini
call wrote. The invitee emails only go out once
`NEXT_PUBLIC_DIGEST_FROM` is an address on a domain verified in Resend: the default sender, `onboarding@resend.dev`,
only delivers to the Resend account's own address, so until then the cron skips them and says why. It claims each
person's `digest_runs` row for the week before sending, so a second run that week sends nothing; a failed send marks
the row `failed` and the next run can try again. For my digest, Gemini writes the subject and summary from aggregates
only (`src/lib/ai/digest-ai.ts`); Win and Target entries are sent to Gemini, to be shortened, only when the Journal
page's setting is on (off by default, `profiles.journal_ai_summary_enabled`). If Gemini isn't available, the template
digest goes out. **Send test** on `/digest` uses the same summary. To see everyone's email without sending anything:

```bash
curl -H "Authorization: Bearer $CRON_SECRET" "http://localhost:3000/api/cron/weekly-digest?dryRun=1"
```

## Run it

```bash
npm install
npm run dev        # http://localhost:3000
npm test           # unit tests for the stats, parser and summaries
npm run lint
npm run typecheck
```

## How it's put together

- `src/lib/expense-stats.ts` — every expense number as pure, unit-tested functions. The API routes will reuse it.
- `src/lib/expense-parser.ts` — the quick-add rule parser (the no-AI fallback from the spec).
- `src/lib/portal-summary.ts`, `src/lib/digest.ts` — what Home and the digest read from each module.
- `src/lib/data/store.ts` — the mock data layer. Row shapes match the Supabase tables (`src/lib/types.ts`).
- `src/lib/data/expense-book.ts` — expenses, categories, settings and budget history from Supabase (or the mock store in demo mode). Settings save through the `save_expense_settings` function in one transaction.
- `src/lib/data/goals.ts` — goals with their milestones and sub-goals (or the mock store in demo mode). New goals save through the `create_goal` function in one transaction.
- `src/lib/data/journal.ts` — journal entries (or the mock store in demo mode).
- `src/lib/data/fetch-all.ts` — loads every page of a query (the Data API returns at most 1,000 rows at a time).
- `src/lib/data/job-board.ts` — job matches and agent runs from Supabase (or the mock store in demo mode).
- `src/lib/supabase/*` — browser, server and proxy clients (publishable key; RLS does the rest).
- `src/proxy.ts` — the auth gate (Next.js 16 "proxy", formerly middleware); refreshes the Supabase session.
- `src/features/*` — one folder per module; `src/components/*` — shared UI and charts.
- Design tokens: `src/styles/tokens.css` (CSS variables from the spec), mirrored in `src/lib/theme.ts` for Chart.js.

## Differences from the spec

The spec targets Angular. This app is **Next.js 16 (App Router) + React 19 + Tailwind 4** instead:

- `ng2-charts` → `react-chartjs-2` (still Chart.js)
- `NG_APP_*` env vars → `NEXT_PUBLIC_*` (see `.env.example`)
- `GEMINI_MODEL` → `GEMINI_MODELS`, a fallback list: the next model is tried when one times out or is overloaded
- `@google/genai` SDK → Gemini's REST API via `fetch` (`src/lib/ai/gemini.ts`), so the fallback and timeouts are explicit
- AI routes read no tables yet: expenses still live in the browser, so the page sends the aggregates (insights) or rows
  (Ask), and insights are cached in `localStorage` instead of `ai_insight_cache`. Switch both once expenses move to Supabase.
- Vercel `/api` functions → Next.js route handlers under `src/app/api` (when the backend lands)
- Angular `authGuard` → `src/proxy.ts`
- **Send test** on `/digest` emails the previewed digest through Resend (`POST /api/digest/test`, needs `RESEND_API_KEY`
  and `DIGEST_TO_EMAIL`).
- Keep-alive: a GitHub Actions workflow (`.github/workflows/keep-supabase-alive.yml`) queries `profiles` every 8 hours
  instead of the daily `/api/cron/keepalive` Vercel cron. It needs the repo secrets `SUPABASE_URL` and
  `SUPABASE_SECRET_KEY` (the `sb_secret_…` key; `anon` can't read any table).

## Database

The Supabase project `the-portal` (ref `dpbioilargqxniuhdvfw`) has the full schema applied from
[`supabase/migrations/`](supabase/migrations): profiles, expenses (categories, expenses, settings,
budget history, insight cache), goals + milestones + sub-goals, journal, job matches + agent runs, reminders, and digest runs.
A trigger keeps `goals.progress_pct` and `status` in step with `goal_subgoals` (same rule as `src/lib/goal-progress.ts`).
Every table has row-level security limited to its owner, and `anon` has no access at all.
Signing up (invite only) seeds the profile with the invite's tools, settings, 8 categories and the first budget row. Types: `src/lib/database.types.ts`.

Who writes what:

| Table | Signed-in user | Server only (service role) |
|---|---|---|
| expenses, categories, expense_settings, budget_history, goals, goal_milestones, goal_subgoals, journal_entries, reminders | read + write | — |
| profiles | read; update `display_name` and `journal_ai_summary_enabled` only (never `tools`) | sign-up trigger writes `tools` |
| invites | — | owner only (dashboard / service role) |
| job_matches | read, delete, change `status` only | job agent inserts |
| agent_runs, ai_insight_cache, digest_runs | read | job agent / API / cron write |

## Next: connecting the backend

1. Have the AI routes read rows server-side and cache insights in `ai_insight_cache`.
2. Deploy to Vercel (Hobby): import the repo and set `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`,
   `SUPABASE_SERVICE_ROLE_KEY`, `ALLOWED_USER_ID`, `GEMINI_API_KEY`, `GEMINI_MODELS`, `RESEND_API_KEY`,
   `DIGEST_TO_EMAIL` and `CRON_SECRET`. Check the cron under Settings → Cron Jobs, then add the Vercel URL to
   Supabase Auth → URL Configuration. Keep-alive stays on GitHub Actions.
