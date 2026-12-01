# backend (`packages/backend`) — Agent Rules

## Package manager

- This is part of the root pnpm monorepo. Run installs from root (`pnpm install`).
- Always use `pnpm` for installs, scripts, and lockfile updates (e.g. `pnpm --filter d-backend ...`).
- Do NOT use `npm` or `yarn`. `package-lock.json` and `yarn.lock` are gitignored; only the root `pnpm-lock.yaml` is tracked.

## Development database

- Keep `packages/backend/.env` local to this checkout and gitignored. Use `.env.example`
  as a variable reference; get credentials from an approved source.
- On `u1VS2IxHrOEEIrLoeXOI`, use the existing MongoDB service and provision a
  worktree-specific database and app user as described in the
  [worktree guide](../../docs/agent-worktrees.md#mongodb-on-u1vs2ixhroeirloexoi).
  The backend must use the dedicated app credentials.

## Development OpenRouter key

- On `u1VS2IxHrOEEIrLoeXOI`, read `OPENROUTER_API_KEY` from `/root/keys`
  and set it in this worktree's gitignored `.env`. Do not source the entire
  keys file or expose the value in output.
