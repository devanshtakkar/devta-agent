# Worktree environment setup on Windows

Follow the [worktree guide](agent-worktrees.md) for installing dependencies,
configuring ports and URLs, starting the dev servers, and verifying auth and
CORS. On the dedicated dev server `u1VS2IxHrOEEIrLoeXOI`, use the
[local MongoDB provisioning steps](agent-worktrees.md#mongodb-on-u1vs2ixhroeirloexoi)
instead of the Windows credential source below.

Always use the server's public IP in frontend/backend `.env` URLs — never
localhost, a private IP, or a hostname. Never use the shared cloudflared tunnel
hostnames (e.g. `*.minepicoin.com`) for a worktree. See
[agent-worktrees.md](agent-worktrees.md) for host-network and worktree guidance.

## Do this

0. Install dependencies from the worktree root (never inside `packages/*`):

   ```powershell
   pnpm install
   ```

1. Find a free backend port. Start at `5000`; if it is in use, bump by one and
   keep checking until free.

   ```powershell
   $port = 5000
   while (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) { $port++ }
   $port
   ```

2. Copy both example files to `.env`:

   ```powershell
   Copy-Item packages\backend\.env.example  packages\backend\.env  -Force
   Copy-Item packages\frontend\.env.example packages\frontend\.env -Force
   ```

3. On the Windows dev host, read `C:\home\kiki\keys\env-variables.txt` and copy the `MONGODB_URI` and
   `OPENROUTER_API_KEY` values from it into `packages/backend/.env`. If the
   file does not exist, ask the user for these two values.

   To enable Venice as a second provider, set `VENICE_API_KEY` in the same
   backend file and restart the API. In the app, go to **Settings → Add a
   model → Venice**, then choose the added model from the chat picker.

4. Set `$serverHost` to the server's public IP. In `packages/backend/.env`, set
   `PORT` to the port from step 1 and `BETTER_AUTH_URL` to
   `http://<serverHost>:<port>`.

5. In `packages/frontend/.env` set `VITE_API_URL` to `http://<serverHost>:<port>`
   (same backend port), overwriting the tunnel value from the example.

6. Start the frontend dev server and **read the port it prints** — Vite
   auto-bumps `5173` → `5174` → … when the port is busy:

   ```powershell
   pnpm dev:frontend
   ```

   ```text
   ➜  Network: http://<serverHost>:5174/
   ```

   Set `FRONTEND_URL` in `packages/backend/.env` to that exact printed URL
   (`http://<serverHost>:5174` in the example). This value drives Express CORS and
   better-auth `trustedOrigins`, so it must match the frontend origin.

7. Start the backend *after* the frontend, then verify:

   ```powershell
   pnpm dev:backend
   ```

   - `GET http://<serverHost>:<port>/health` returns `{"ok":true}`.
   - Sign in with the credentials in `AGENTS.local.md`.

## Or run this

From the new worktree's repo root, this performs steps 0–5 in one shot. The
frontend port is not known until Vite runs, so it sets `FRONTEND_URL` to
`http://<serverHost>:5173` as a default — you MUST still do step 6 and overwrite it
with the port Vite actually prints before starting the backend.

```powershell
$keys = "C:\home\kiki\keys\env-variables.txt"
$serverHost = Read-Host "Public IP address of this server"

pnpm install

$port = 5000
while (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) { $port++ }

Copy-Item packages\backend\.env.example  packages\backend\.env  -Force
Copy-Item packages\frontend\.env.example packages\frontend\.env -Force

$mongo = (Select-String -Path $keys -Pattern '^MONGODB_URI=').Line
$orKey = (Select-String -Path $keys -Pattern '^OPENROUTER_API_KEY=').Line

$backend = Get-Content packages\backend\.env
$backend = $backend -replace '^PORT=.*',              "PORT=$port"
$backend = $backend -replace '^FRONTEND_URL=.*',      "FRONTEND_URL=`"http://$($serverHost):5173`""
$backend = $backend -replace '^BETTER_AUTH_URL=.*',   "BETTER_AUTH_URL=`"http://$($serverHost):$port`""
$backend = $backend -replace '^MONGODB_URI=.*',       $mongo
$backend = $backend -replace '^OPENROUTER_API_KEY=.*', $orKey
Set-Content packages\backend\.env $backend

"VITE_API_URL=`"http://$($serverHost):$port`"" | Set-Content packages\frontend\.env

Write-Host "Backend :$port. Now run pnpm dev:frontend, read the printed port, and set FRONTEND_URL in packages\backend\.env to match before starting the backend."
```

## Constraints

- Never commit `.env`; it is gitignored.
- Install deps from the repo root with `pnpm install`, never inside `packages/*`.
- Frontend/backend `.env` URLs must use the server's public IP, never
  localhost, a private IP, or a hostname.
- `FRONTEND_URL` must equal the frontend origin Vite actually serves. If Vite
  bumped to `5174`, use `http://<serverHost>:5174`, not `5173`.
- Start the backend *after* the frontend so CORS / auth origins are correct.
- Do not use the cloudflared tunnel hostnames from `docs/cloudflared-tunnel.md`
  in a worktree; those are for the main checkout only.
