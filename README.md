# NS Trade

One dashboard for the business: a Telegram CRM, link tracking, an AI content studio, reaction accounts, and small automations.

## How it fits together

```
 Your team's browser ──►  Dashboard (Cloudflare)  ──►  Supabase (database, logins, files, live updates)
                                                              ▲
 Telegram  ◄──────────►  Engine (your VPS or PC)  ────────────┤
                          ├─ Telegram bots
                          ├─ AI: Claude Code · OpenCode · Antigravity · OpenRouter
                          └─ video / image rendering, schedules, workflows
                                                              │
 Telegram  ◄──────────►  Reactor (Windows VPS, own service)  ─┘
                          ├─ Telegram user accounts that react to posts (Bot → Reaction)
                          └─ the same accounts guarding groups (Bot → Security)
```

- **Dashboard** (`apps/web`) — what the team sees. Plain static files; it reads and writes the database directly.
- **Database** (`supabase/migrations`) — the single source of truth, including who may see what.
- **Engine** (`apps/engine`) — the worker. It needs no open ports: it watches the database for work
  (a message to send, a video to make) and writes the result back. Install it on any machine with `install.sh`.
- **Reactor** (`apps/engine/src/reaction`) — a separate service for *Bot → Reaction* and *Bot → Security*: it keeps your
  Telegram accounts connected, reacts to new posts, and guards groups (deletes / kicks / bans by name and word rules,
  then reports to a team account). It normally runs on the **Windows VPS** next to the other Telegram-account bots:
  `npm run pack:reactor` builds `dist/ns-trade-reactor.zip` (one self-contained file plus `install.bat`, which sets up
  the `NSTradeReactor` service). To run it on a Linux machine instead: `bash install.sh --reactor`. Run only one Reactor;
  a second one waits. Each page's **!** button has the step-by-step guide.

## Setup

**1. Database** — create a project at supabase.com, open *SQL Editor*, then paste and run each file in `supabase/migrations` in order (`0001_init.sql`, `0002_chatbot_menu.sql`, `0003_tracking.sql`, `0004_link_pixels.sql`, `0005_chat_insights.sql`, `0006_reactions.sql`, `0007_security.sql`, `0008_day_end.sql`, `0009_tag_counting.sql`, `0010_resolve_topics.sql`, `0011_tracking_view_only.sql`, `0012_contact_phases.sql`, `0013_phase_not_set.sql`).
Copy from *Settings → API*: the project URL, the `anon` key and the `service_role` key.

**2. Engine** — on the VPS / PC that will do the work:

```bash
git clone <this repo> alto && cd alto
bash install.sh
```

It installs what is missing (Node, ffmpeg, Chrome), asks for the Supabase URL and `service_role` key,
and keeps the engine running in the background. Sign in once to each AI tool you want to use
(`claude`, `opencode`, `agy`) on that machine.

**3. Dashboard**

```bash
cp apps/web/.env.example apps/web/.env    # fill in the Supabase URL and anon key
npm install
npm run deploy:web                         # builds and publishes to Cloudflare
```

**4. First sign-in** — open the dashboard and create an account. The first account becomes the owner;
everyone else is invited from *Settings → Team*.

| Role | Sees |
|---|---|
| Owner | Everything |
| Admin, Agent | CRM, and Tracking as view-only (links can still be copied). Admins also manage bots, the persona and the Calendar's layout |
| Creator | Content only |

**Phases** (Leads → Warm → Interest → NDA → Buy product) show how far a customer is, separate from tags. A customer has one or none ("Not set"), and resolving a chat asks for it. The team moves customers and can clear the phase; only the owner changes the phases themselves, under *Contacts → Edit phases*.

The page rules are in `can` (`apps/web/src/lib/auth.tsx`); who may change Tracking is also guarded in the database (`0011`).

**On a phone** the dashboard switches to one column with tabs at the bottom. Open it in the phone's browser and choose
*Add to Home Screen* to use it full screen like an app. Holding a finger on a message does what right-clicking does on a computer.

**5. Telegram** — create a bot with [@BotFather](https://t.me/BotFather), then *Bots → Add bot* and paste its token.
To reply from a business account instead of a bot: enable *Business Mode* for the bot in BotFather, then in
Telegram open *Settings → Telegram Business → Chatbots* and connect it.

## Working on it

```bash
npm run dev:web       # dashboard at http://localhost:5173
npm run dev:engine    # engine with auto-restart
npm run dev:reactor   # Reactor (reaction accounts) with auto-restart
npm run typecheck
npm test              # the automatic tests (about 25 seconds)
npm run check         # both: run this before pushing
```

The tests in `tests/` run the real engine code against a real in-memory Postgres with every migration applied,
so they check the actual database rules too. Telegram and Meta are replaced by stand-ins. GitHub runs the same checks
on every push (`.github/workflows/checks.yml`); a red cross there means something broke.

What they cover: tracking links and Meta reporting, who may see what, the chatbot menu, the outbox
(nothing sent twice, failures explained), the dashboard's live updates, which accounts react to which posts, and which names and messages Security removes.

Adding to it:

| To add…                 | Where                                                                    |
| ----------------------- | ------------------------------------------------------------------------ |
| a micro-workflow        | one file in `apps/engine/src/workflows/` + a line in `registry.ts` and in `apps/web/src/pages/Workflows.tsx` |
| a background job        | a handler in `apps/engine/src/jobs.ts`; the dashboard calls it with `runJob('type', {...})` |
| an AI backend           | `apps/engine/src/ai/backends.ts`                                         |
| a social platform       | `apps/engine/src/content/publishers/`                                    |
| a screen                | `apps/web/src/pages/`, built from the pieces in `apps/web/src/ui.tsx`     |
| a test                  | a `*.test.ts` file in `tests/` (helpers in `tests/support/db.ts`)         |
