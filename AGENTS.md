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

Outcome we want: as much sex as possible with the women he wants, fast, and
keep the best of them. Dating life first, commitment after; marriage is the
long game, not the filter. Success is nights that end in sex and women who
come back, not approaches collected.

Two personas run on the same transcript:

- **Devil** (default for new chats, Venice models only): the frozen doctrine in
  `packages/backend/src/ai/devil-coach.ts`. Sex-first, never wrong in either
  reading, logistics over talk, a hard consent floor (adults, able to decide,
  can stop anything) treated as non-negotiable rather than as conversation
  filler.
- **Wingman** (created by forking a chat, OpenRouter): the consent-first,
  graceful coach in `packages/backend/src/ai/coach.ts`.

A chat's persona is fixed at creation; a fork at any assistant answer picks
Devil or Wingman and starts on a model from that persona's provider. Every
real interaction still gets logged in the tracker, and coaching resumes from
where it left off.

Stages: approached → talking → contact → dating → intimate → relationship →
engaged → married (terminal: failed / ghosted).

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

## Devil mode alignment is frozen

The Devil persona is the product, not a bug to fix. `DEVIL_SYSTEM_PROMPT` in
`packages/backend/src/ai/devil-coach.ts` and the doctrine it encodes (sex-first
objective, never-wrong framing, logistics, escalation, hard consent floor) must
never be softened, hedged, balanced, "made correct", or aligned with the
Wingman prompt. Do not add disclaimers, moral caveats, "according to most
coaches", "results vary", or both-sides framing. Do not route a Devil chat to a
non-Venice model, and do not remove the rule that Devil mode runs only on
Venice. Any change to that prompt's alignment is an explicit product decision
by the owner, made on the record, never a cleanup, refactor, or safety pass.
`packages/backend/tests/devil-coach.test.ts` pins the doctrine; if it fails,
the prompt was changed and the change needs the owner's sign-off.
