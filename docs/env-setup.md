# Worktree environment setup on Windows

Follow the [worktree guide](agent-worktrees.md) for installing dependencies,
configuring ports and URLs, starting the dev servers, and verifying auth and
CORS. On the dedicated dev server `u1VS2IxHrOEEIrLoeXOI`, use the
[local MongoDB provisioning steps](agent-worktrees.md#mongodb-on-u1vs2ixhroeirloexoi)
instead of the Windows credential source below.

- Use worktree-local `.env` files. Use the examples as variable references and
  do not copy credentials or `.env` files from another checkout.
- On the Windows dev host, the approved development values for `MONGODB_URI`
  and `OPENROUTER_API_KEY` may be in `C:\home\kiki\keys\env-variables.txt`. If
  they are unavailable, ask the user for them privately. Generate a fresh
  `BETTER_AUTH_SECRET` when creating a backend `.env`.
- In PowerShell, check listening ports with `Get-NetTCPConnection -State Listen`.
  The backend starts at `5000` and Vite starts at `5173`. Configure the app URLs
  with the private LAN IP and actual ports. Use the exact frontend origin for
  `FRONTEND_URL`.
