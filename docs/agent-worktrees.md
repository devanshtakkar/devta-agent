# Developing and testing in agent worktrees

This repository is a pnpm monorepo. Each agent should make changes and run its
own frontend/backend from its own worktree, so its code and dev servers are
isolated from other agents and the main checkout.

## Start from a worktree

1. From the worktree root, install dependencies (each worktree needs its own
   `node_modules`):

   ```sh
   pnpm install
   ```

2. Set up this worktree's gitignored `packages/backend/.env` and
   `packages/frontend/.env`. Use the `.env.example` files as references for
   variable names. Do not copy `.env` or database credentials from the main
   checkout or another worktree. Reuse valid local settings already in this
   worktree. On `u1VS2IxHrOEEIrLoeXOI`, [provision a worktree database](#mongodb-on-u1vs2ixhroeirloexoi)
   on the existing MongoDB service and read only `OPENROUTER_API_KEY` from
   `/root/keys` for `packages/backend/.env`. On other hosts, obtain development
   MongoDB and OpenRouter credentials from approved sources. Generate a fresh
   `BETTER_AUTH_SECRET` for a new backend environment. Never print, paste into
   agent output, or commit secrets.

3. Choose an unused backend port (the default is `5000`) and keep the backend
   settings in sync. Set `PORT` in `packages/backend/.env`, and set
   `BETTER_AUTH_URL` and `VITE_API_URL` to
   `http://<server-lan-ip>:<backend-port>`. Use the server's LAN IP for every
   frontend/backend URL — never `localhost`, `127.0.0.1`, a public IP, or a
   hostname.
   The backend will try successive ports if `PORT` is occupied. If it does,
   update `BETTER_AUTH_URL` and `VITE_API_URL` to the actual port printed by the
   backend, then restart both services so API requests and auth use that port.

4. Start the frontend and note the exact URL/port Vite prints:

   ```sh
   pnpm dev:frontend
   ```

   Vite binds to `0.0.0.0` for access from the host network and automatically
   advances from `5173` when that port is occupied. Set `FRONTEND_URL` in
   `packages/backend/.env` to the exact frontend origin using that same
   server LAN IP (for example, `http://<server-lan-ip>:5174`). This is required
   for CORS and auth. Restart affected processes after editing `.env`.

5. In a second terminal, start the backend:

   ```sh
   pnpm dev:backend
   ```

   The backend binds to `0.0.0.0`, tries the configured `PORT`, and advances
   while a port is occupied. Check its startup output for the actual port, then
   verify `http://<server-lan-ip>:<backend-port>/health` returns
   `{"ok":true}`.

   Also verify that CORS allows the exact frontend origin. A successful HTTP
   status (including `200`) does not by itself mean the browser accepted the
   response. For example, with `curl`:

   ```sh
   curl -i "http://<server-lan-ip>:<backend-port>/api/auth/get-session" \
     -H "Origin: http://<server-lan-ip>:<frontend-port>"
   ```

   Confirm `Access-Control-Allow-Origin` exactly matches
   `http://<server-lan-ip>:<frontend-port>` and
   `Access-Control-Allow-Credentials: true` is present. If not, correct
   `FRONTEND_URL` in the backend `.env` and restart the backend. If the backend
   selected a different port than configured, also correct `BETTER_AUTH_URL`
   and the frontend's `VITE_API_URL`, then restart both services.

6. Test using the local login credentials in `AGENTS.local.md`. If those
   credentials do not work, ask the user for updated credentials; do not guess
   or create an account.

## MongoDB on u1VS2IxHrOEEIrLoeXOI

This is a dedicated development server. Agents running as OS root may
provision a development database on the existing `mongod` system service
(port `27017`). Confirm the hostname and check `systemctl is-active mongod`.
If the service is stopped, start the installed service; do not run a separate
`mongod` instance or change its authentication or bind address.

1. Use the root-only admin URI in `/root/.config/mongodb/mongodb_admin.uri`.
   Read it inside the provisioning process and confirm it targets the local
   service. Keep it out of command-line arguments, logs, and `.env` files.
2. Choose a database name unique to this worktree, such as
   `devta_<worktree_slug>` with a unique suffix if needed. If this worktree
   already has a working URI for its own database, reuse it. Otherwise create
   an application user in the new database with a generated password and
   `readWrite` on that database only. Do not overwrite another checkout's
   database or user. MongoDB materializes the database on the first write.
3. Store the application user's URI as `MONGODB_URI` in this worktree's
   `packages/backend/.env` with file mode `0600`. The local Unix socket is
   `/tmp/mongodb-27017.sock`; its URI form is
   `mongodb://<user>:<password>@%2Ftmp%2Fmongodb-27017.sock/<database>?authSource=<database>`.
   Escape the credential components if needed. Verify authenticated access
   with the app credentials (a `ping` alone does not verify access) and let
   the backend seed its defaults on startup.

This provisions a MongoDB user, separate from the Devta login in
`AGENTS.local.md`.

## Host-network access and safety

On the Linux development machine `u1VS2IxHrOEEIrLoeXOI` (verify with
`hostname`), run **both** the Vite frontend and the Express backend bound to
`0.0.0.0`. From the worktree root, start the frontend with `pnpm dev:frontend`
and the backend with `pnpm dev:backend` in separate terminals. Both commands
already bind to `0.0.0.0` in this repo.

`0.0.0.0` is the listen address. Use the server's LAN IP and actual ports in
app URLs. Listener binding and firewall access are separate: allow the access
needed for testing, and get authorization before exposing development servers
or credential-bearing endpoints publicly. Do not use the main checkout's
Cloudflare tunnel for a worktree. If accessing Vite through an approved private
hostname, the Vite config's `allowedHosts` must permit it.

## Worktree hygiene

- Keep changes isolated to the requested task and commit from the repository
  root. Never stage `packages/frontend` or `packages/backend` as gitlinks.
- Never commit `.env`, `AGENTS.local.md`, credentials, or generated local data.
- Use `pnpm` only; installs always run at the worktree root.
- Stop the dev processes when finished. When reporting test results, include
  the actual frontend/backend ports and any setup limitations, but never include
  secret values.
- For Windows environment setup notes, see [env-setup.md](env-setup.md).
