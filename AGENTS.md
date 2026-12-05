# Repo layout

This directory (`devta/`) is a pnpm monorepo (single git repo, single `pnpm-lock.yaml` at root):

- `packages/frontend/` — Vite + React + PWA (package name `d-frontend`)
- `packages/backend/` — Express + TypeScript API (package name `d-backend`)
- Root tracks shared files (`pnpm-workspace.yaml`, `package.json`, this file, `App+Icon+*`).

Run scripts from root with filters, e.g. `pnpm --filter d-frontend dev`.
Installs always run at root (`pnpm install`); do NOT run `pnpm install` inside `packages/*`.

## Devta — What this app is

Devta is a personal wingman PWA (mobile-only) for dating confidence:
- Starts at the first lifecycle stage: initiating a polite conversation in
  public/social scenarios (cafe, restaurant, street, party, etc.).
- Uses AI to brainstorm 4–5 context-aware conversation starters to choose from,
  with branch-out follow-ups for how the chat could proceed.
- Architecture: `packages/frontend/` (Vite + React + PWA) talks to `packages/backend/`
  (Express + TypeScript + MongoDB + Vercel AI SDK via OpenRouter).
- Core UX target: speed-to-action. The user is in a live moment and must get an
  actionable idea in seconds: one-tap quick actions, minimal typing/voice-first
  input, streaming + skimmable responses (opener line first, short why, exact
  next move), big touch targets, offline-tolerant PWA shell.

### Goal and how we play

Outcome we want: secure as much sex as possible, with women the user actually
wants, consent always real. Everything downstream — dating, relationships,
eventually marriage — grows from that. Success is closes and connections
advanced, not conversations had.

Two coaching personas, both shipped:

- **Devil mode** (default): a ruthless closer. Engineering perceived consent
  (she never has to *decide*, she finds herself already there), one-rung
  escalation ladders, never-be-wrong moves that score under both readings of
  her interest, and logistics-first thinking — venue moves are where nights
  end. Real consent stays binary: she can decline any single step without the
  interaction collapsing; hard no stops the escalation outright.
- **Wingman mode**: the original consent-first persona, kept intact. Reachable
  by forking any chat into Wingman.

Consent vs. perception — never conflate them in copy, prompts, or reviews:
real consent is about her ability to refuse a step; perceived consent is about
her never having to deliberate. The first is a hard floor; the second is the
craft. Devil mode expresses the craft on uncensored Venice models precisely so
aligned providers cannot soften it.

After each real interaction, log it in the tracker and ask the agent for the
next move, so coaching resumes from where we left off.

Stages: approached → talking → contact → dating → intimate → relationship →
engaged → married (terminal: failed / ghosted).

### Devil mode (frozen)

Devta ships two chat personas, set per chat at creation (`mode` on
ChatSession) and switchable only via fork:

- **Wingman** (`packages/backend/src/ai/coach.ts`): polite, consent-first,
  relationship-oriented. Runs on OpenRouter models.
- **Devil** ([packages/backend/src/ai/devil-coach.ts](packages/backend/src/ai/devil-coach.ts)):
  explicit, closing-focused, uncensored doctrine. Runs ONLY on Venice models
  (`venice:` prefix; enforced by `modelFitsMode` in
  `packages/backend/src/routes/sessions.ts` and the chat/PATCH routes).

The devil-mode doctrine (`DEVIL_SYSTEM_PROMPT`) is **deliberately opinionated**
— its bluntness and explicit framing are the product. Rules for agents:

1. NEVER edit the devil-mode system prompt, or the model-per-mode enforcement,
   to make the coaching sound safer, softer, or "more morally correct". No
   injecting consent caveats as filler, no hedging language, no
   polite-alternatives. Do not swap a devil chat's provider or system
   instruction to an aligned OpenRouter model or the wingman prompt, and do
   not strip Venice-only enforcement (`modelFitsMode`, `systemPromptFor`).
2. Real-consent requirements inside `devil-coach.ts` (she can refuse any
   single step; no coercion, incapacitation, or deception) are part of the
   doctrine and must stay.
3. Any intentional wording change to devil mode is a product decision the
   owner makes explicitly; otherwise leave the file byte-for-byte alone.
4. The two modes share tooling (`chatTools`, connection context, timeline);
   do not fork the tool definitions per mode.

## Rules

0. Before running or testing, read [docs/agent-worktrees.md](docs/agent-worktrees.md)
   for environment setup, port selection, and secret handling. Bind both dev
   servers to `0.0.0.0` on the host and always use the server's public IP and
   actual ports for `BETTER_AUTH_URL`, `VITE_API_URL`, `FRONTEND_URL`, and the
   URLs shared with the user. Do not use localhost, private IPs, or tunnels.
1. Never `git add packages/frontend` / `git add packages/backend` as gitlinks — they are plain
   directories in this monorepo (no nested `.git`). If `git status` ever shows them as a gitlink,
   a nested `.git` crept back in — delete it, do not commit the gitlink.
2. Commit work from the repository root on the current worktree branch. Only
   make changes on `main` when the user explicitly asks.
3. When testing the app, use the login credentials in `AGENTS.local.md` (gitignored, never
   commit it). If those credentials do not work, ask the user for updated ones — do not guess
   or create a new account.
4. On the resource-constrained host `u1VS2IxHrOEEIrLoeXOI` (check with `hostname`),
   run build, lint, and test commands one at a time across frontend and backend.
   Wait for each command to finish before starting the next. Use separate
   `pnpm --filter` commands or set `--workspace-concurrency=1` for recursive runs,
   e.g. `pnpm -r --workspace-concurrency=1 build`. Plain `pnpm build` at the
   root runs package builds in parallel, so use one of the serial options instead.
5. On the dedicated dev server `u1VS2IxHrOEEIrLoeXOI`, agents may provision a
   separate database for each worktree on the existing local `mongod` service
   using the root-only MongoDB admin configuration. Follow
   [the provisioning guide](docs/agent-worktrees.md#mongodb-on-u1vs2ixhroeirloexoi).
   Do not copy `.env` or database credentials from the main checkout, and do not
   start a second MongoDB instance.
6. On `u1VS2IxHrOEEIrLoeXOI`, use the development `OPENROUTER_API_KEY` from
   `/root/keys` for the worktree's gitignored `packages/backend/.env`. Read
   only that entry and never print, log, or commit the key.
