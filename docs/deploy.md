# Deploying assistant-hub

This is the operational companion to [README.md](./README.md). It describes the single-host setup the
project is developed against: Node + systemd + a local pi-web instance.

## What you need

| Piece | Why | Notes |
|---|---|---|
| Node.js 22+ | runs the BFF and the frontend build | see `.nvmrc` |
| a reachable **pi-web** instance | the actual agent runtime — this project is only the shell | set `PI_WEB_URL`; needs its Basic Auth credentials if enabled |
| `bwrap` (bubblewrap) | sandboxed assistants | only required if you use `sandbox: true` assistants |
| a directory per assistant | each assistant's working dir becomes its sandbox root | typically `assistants/<slug>/` |

## Environment variables

| Variable | Required | Meaning |
|---|---|---|
| `HUB_PASSWORD` or `HUB_PASSWORD_FILE` | **yes in production** | the single login password. If unset, authentication is **disabled** and every API route is open — only acceptable on a laptop |
| `PI_WEB_URL` | yes | where pi-web listens, e.g. `http://172.17.0.1:30141` |
| `PI_WEB_USER` / `PI_WEB_PASSWORD` | if pi-web has Basic Auth | kept server-side; the browser never sees them |
| `SANDBOX_NO_NET=1` | optional | cuts sandbox network access — **the model cannot be reached, so the assistant stops working**; only useful for pure-local tools |

## Layout

```
assistant-hub/
  server/          BFF (Express, ESM)
    data/          runtime state: state.json, usage.json, rooms.json, sandboxes/
  web/             frontend (Vite + React)
    scripts/       regression suite — see the table below
  site/            build output served over HTTP (gitignored)
  assistants/      one directory per assistant (its cwd, its AGENTS.md)
```

`server/data/` holds **runtime state, not source**. Back it up; it is not in git.

## First deploy

```bash
git clone <repo> /root/assistant-hub && cd /root/assistant-hub

# password
install -m 600 /dev/null .hub-password
printf '%s' 'your-password' > .hub-password

# backend deps
cd server && npm install

# frontend build (must go through npm run build — it runs tsc first)
cd ../web && npm install && npm run build
```

### systemd unit

```ini
[Unit]
Description=assistant-hub site + BFF
After=network-online.target

[Service]
Type=simple
Environment=HOME=/root
Environment=PI_WEB_URL=http://172.17.0.1:30141
Environment=HUB_PASSWORD_FILE=/root/assistant-hub/.hub-password
WorkingDirectory=/root/assistant-hub/server
ExecStart=/usr/local/nodejs/bin/node index.mjs
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

The BFF serves the static build from `site/` **and** the API on the same port — you do not need a second
web server. If you put a reverse proxy in front, make sure it forwards `HEAD` correctly and does not strip
the security headers.

## Sandboxed assistants

A `sandbox: true` assistant runs inside `bwrap` with:

- only its own directory writable (mounted at `/work`)
- its agent config (`auth.json`, `models-store.json`) mounted read-only from a directory **outside** the
  writable root
- a whitelisted environment (no `process.env` passthrough)

The agent config's `baseUrl` points at the **credential proxy** (`server/credential-proxy.mjs`, loopback
only), so the key inside the sandbox is a placeholder. See [SPEC.md §14](./SPEC.md) for why this is
mandatory rather than optional.

Verify after deploying:

```bash
# should print a placeholder, not a real key
bwrap ... /bin/sh -c 'cat /root/.pi/agent/auth.json'
```

If it prints a real key, stop and rotate the credential — the proxy is not in the path.

## Regression suite before you ship

Run from `web/`. Export `NO_PROXY` with your domain first, otherwise a local proxy will interfere.

| Command | Covers | Expected |
|---|---|---|
| `npm run build` | types + bundle | exit 0 |
| `npm run secret` | credentials not in repo/sandbox | `6/6 passed` |
| `npm run smoke` | first paint | all pass |
| `npm run states` | empty / loading / error states | `25/25` |
| `npm run audit` | console clean on every page | `16/16` |
| `npm run ux` | interaction + mobile | `10/10` |
| `npm run guard` | failures never degrade silently | `10/10` |
| `node scripts/e2e.mjs` | end-to-end flows | `30/30` |

`./release.sh` runs the gate and only restarts the service if everything is green.

## Upgrading

```bash
git pull
cd web && npm ci && npm run build   # npm ci, not install, so the lockfile wins
cd .. && ./release.sh
```

`server/data/` is never touched by an upgrade. If a release changes the state schema, the migration runs
on first read — back up `server/data/` before upgrading anyway.

## Known operational gotchas

- **`/api/health` is slow right after a restart** (tens of seconds) while pi-web is probed. It drops to
  single-digit ms once warm. Do not treat the first slow reading as a fault.
- **Rooms read assistant config fresh on every turn**, but a room's stored session may have been created
  under an older tool policy — those sessions get rebuilt when the whitelist is explicit.
- **Quotas are checked before each turn against already-recorded spend.** One allowed turn can overshoot.
- **Sandboxed assistants cannot join rooms** (they are refused with an explicit error). Rooms only support
  host-executed assistants for now; see [SPEC.md §15](./SPEC.md) item 1.
