# Architecture

How a message gets from a browser to the model and back, and which file owns which piece.

## The three layers

```
┌─────────────┐   HTTP/SSE    ┌──────────────┐   HTTP/SSE   ┌──────────────────┐
│  web/       │ ────────────► │  server/     │ ───────────► │  pi-web / pi RPC │
│  React SPA  │ ◄──────────── │  BFF         │ ◄─────────── │  (agent runtime) │
└─────────────┘               └──────────────┘              └──────────────────┘
                                     │
                                     └── server/data/*.json  (state, usage, rooms)
```

**The browser never talks to the agent runtime.** pi-web is protected by Basic Auth that amounts to shell
access to the machine; the BFF holds those credentials server-side and re-exposes a narrow, session-cookie
API. This is the single most important boundary in the project — don't add a route that proxies arbitrary
pi-web paths to the browser.

## The two execution modes

An assistant either runs **on the host** (through pi-web) or **in a sandbox**:

| | host mode | sandbox mode |
|---|---|---|
| flag | `sandbox: false` (default) | `sandbox: true` |
| transport | HTTP to pi-web `/api/agent/*` | `pi --mode rpc` subprocess over stdio |
| isolation | none — the assistant can touch the machine | bwrap: own dir at `/work`, no network cut |
| credentials | host's `auth.json` | placeholder key + local credential proxy |
| implemented in | `server/index.mjs` | `server/sandbox.mjs` + `server/credential-proxy.mjs` |

Both paths emit the **same SSE event shape** (`start` / `delta` / `tool_exec` / `tool_result` / `done` /
`error`), so the frontend does not know or care which one it is talking to. Keep it that way — if you add
an event, add it to both.

**Rooms currently only support host mode.** A sandboxed assistant is refused with an explicit error at
room creation and at turn time (`server/rooms.mjs`). Silently falling back to host execution would be a
security regression; see SPEC §15 item 1.

## Message flow (single chat)

1. `POST /api/assistants/:slug/chat` — `server/index.mjs`
2. quota check (if the assistant has `quota`) → 429 on exceed
3. resolve the assistant's **active topic** → its pi session id
4. open the upstream stream *before* sending the prompt (otherwise the first tokens are lost)
5. pipe deltas to the browser as SSE
6. on `agent_end`: release the session lock, append usage, persist the topic

The session lock is a `Map` with a TTL. Every exit path — normal end, error, client disconnect — must
release it, or the assistant stays busy until the TTL expires.

## Data model

All state is plain JSON under `server/data/` (not in git; back it up):

| File | Holds | Written by |
|---|---|---|
| `state.json` | `{ assistants: { slug: { activeTopicId, topics[] } } }` | topic CRUD |
| `usage.json` | `byAssistant`, `byDay`, `byAssistantDay`, `total` | `addUsage()` after each turn |
| `rooms.json` | rooms, members, message log, per-assistant session ids | `server/rooms.mjs` |

Every write goes through an **atomic writer** (temp file + `fsync` + `rename`). A corrupted state file
throws instead of silently falling back to empty — the empty fallback used to be able to overwrite real
data on the next save.

## Assistants are data

An assistant is `assistants/<slug>/AGENTS.md` (persona) plus an entry in `server/assistants.json`
(name, avatar, model, tools, `cwd`, optional `quota`, optional `sandbox`). Export produces a single
Markdown file with YAML frontmatter; import must never carry `cwd`, credentials, history or quota pools.

`cwd` may be relative — it resolves against the repo root, so a clone works on another machine.

## Frontend shape

- `web/src/pages/` — route-level screens (ChatView, RoomChat, Gallery, Settings, …)
- `web/src/components/Turn.tsx` — message rendering: `Inline` (bold/inline-code) and `Blocks` (a deliberately
  small hand-written parser for paragraphs, lists, headings and fenced code — **not** a full Markdown library)
- `web/src/i18n/` — all visible strings; components must not contain literal UI text
- `web/src/api.ts` — the only place that talks to the BFF

## Where the invariants live

If you change one of these, run the matching regression (see `docs/deploy.md`):

| Invariant | Enforced in | Guarded by |
|---|---|---|
| browser never reaches pi-web directly | `server/index.mjs` (no generic proxy route) | code review |
| credentials never in git or in `/work` | `.gitignore`, `server/sandbox.mjs` | `npm run secret` |
| sandbox cannot read the real key | `server/credential-proxy.mjs` | `npm run secret` + manual bwrap check |
| failures never degrade silently | `catch` blocks throw or surface | `npm run guard` |
| every visible string is translated | `web/src/i18n/locales/*.json` | `npm run ux` + manual grep |
| state writes are atomic | `writeState()` in `server/rooms.mjs` | code review |
