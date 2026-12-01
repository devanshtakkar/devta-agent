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

Outcome we want: turn real approaches into a healthy dating life — move each
promising connection through talking, dates and intimacy into a committed
relationship and, eventually, marriage. Success is connections advanced and
kept, not approaches collected.

How we play: open politely in the moment, always with a graceful exit. Give
every interaction one clear next move that advances the connection without
pressure. Build genuine attraction — confidence, leading, playful tension,
physical escalation, emotional connection, women-psychology-backed — instead of
approval-seeking; avoid the friendzone and "nice guy" traps. Consent-first, and
back off gracefully when interest isn't there. After each real interaction, log
it in the tracker and ask the agent for the next move, so coaching resumes from
where we left off.

Stages: approached → talking → contact → dating → intimate → relationship →
engaged → married (terminal: failed / ghosted).

## Rules

0. Before running or testing in any checkout (including the main checkout and all worktrees), read [docs/agent-worktrees.md](docs/agent-worktrees.md) for environment setup, host-network access, port selection, and secret-handling rules. For all development and testing, bind frontend/backend servers to `0.0.0.0` and use the server's LAN IP with the actual ports for frontend/backend URLs, including `BETTER_AUTH_URL`, `VITE_API_URL`, and `FRONTEND_URL` — never `localhost`, `127.0.0.1`, a public IP, or a hostname. Do not expose development servers publicly.
1. Never `git add packages/frontend` / `git add packages/backend` as gitlinks — they are plain
   directories in this monorepo (no nested `.git`). If `git status` ever shows them as a gitlink,
   a nested `.git` crept back in — delete it, do not commit the gitlink.
2. Commit all frontend/backend work from root in this repo (branch `main`, remote `devta-agent`).
3. When testing the app, use the login credentials in `AGENTS.local.md` (gitignored, never
   commit it). If those credentials do not work, ask the user for updated ones — do not guess
   or create a new account.
4. On `u1VS2IxHrOEEIrLoeXOI`, never run the frontend and backend builds at the same time
   because the machine has limited resources. When both are needed, run
   `pnpm --filter d-frontend build` and wait for it to finish before running
   `pnpm --filter d-backend build`. Avoid plain `pnpm -r build` on this machine because it
   can build both packages concurrently.
5. On the dedicated dev server `u1VS2IxHrOEEIrLoeXOI`, agents may provision a
   separate database for each worktree on the existing local `mongod` service
   using the root-only MongoDB admin configuration. Follow
   [the provisioning guide](docs/agent-worktrees.md#mongodb-on-u1vs2ixhroeirloexoi).
   Do not copy `.env` or database credentials from the main checkout, and do not
   start a second MongoDB instance.
6. On `u1VS2IxHrOEEIrLoeXOI`, use the development `OPENROUTER_API_KEY` from
   `/root/keys` for the worktree's gitignored `packages/backend/.env`. Read
   only that entry and never print, log, or commit the key.
