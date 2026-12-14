# assistant-hub

> **Working title.** A lightweight chat shell for [pi](https://github.com/earendil-works/pi) — the look and feel of WeChat/Feishu, the content layout of ChatGPT, the execution power of pi.

English · [简体中文](./README.zh-CN.md)

---

<p align="center">
  <img src="./docs/screenshots/desktop-light.png" alt="Desktop, light theme" width="820">
</p>
<p align="center">
  <img src="./docs/screenshots/desktop-dark.png" alt="Desktop, dark theme" width="400">
  <img src="./docs/screenshots/mobile.png" alt="Mobile" width="170">
</p>

## Why

pi is a superb agent runtime, but its web UI is built for *engineering work*: sessions grouped by directory, raw tool output, dense panels. That's great when you're debugging and tiring when you just want to *talk*.

assistant-hub is the other half: a chat-first shell where

- **every assistant is a file** — a name, an avatar, a persona, a model, a tool allowlist. Copy the file, you copied the assistant.
- **you can talk to one, or put several in a room** and let them argue until they reach a conclusion (with a hard budget, so they can't burn your tokens forever).
- **assistants are shareable** — export one as a single Markdown file, hand it to a friend, they import it into their own deployment.

It does **not** try to be a chat platform. No contacts, no friend requests, no voice calls. Just conversations, assistants, and rooms — running on a backend you control.

## Status

**Early release.** Single and group chats, assistant sharing, and basic multi-user access are implemented.

| Phase | Scope | State |
|---|---|---|
| P0 | Shell: responsive layout, light/dark, i18n | ✅ done |
| P1 | BFF: login, sessions, streaming, tool cards | ✅ done |
| P2 | Assistant definitions, per-assistant sessions, topics | ✅ done |
| P3 | Share an assistant via a read-only page, clone from Markdown | ✅ done |
| P4 | Rooms: multiple assistants in one conversation | ✅ done |
| — | Sandboxed execution (bwrap) for assistants that need tools | ✅ done |
| — | Per-assistant daily/monthly cost quotas | ✅ done |
| — | Multi-user: accounts, ownership, shared-assistant permissions | ✅ basic access and isolation |

### Security model — read this before exposing it

- **Keep the administrator password private.** The password-only login grants administrator access. Regular accounts have separate sessions and restricted access to shared assistants.
- **Sandboxed assistants are file-system isolated, not secret-isolated.** A sandboxed assistant with `bash` can read its own model credentials unless the credential proxy is running — see [SPEC §14](./SPEC.md) for the reasoning and the current mitigation.
- **Quotas are per assistant, evaluated before each turn** against already-recorded spend, so a single allowed turn can still overshoot the cap.
- **Never commit credentials.** `npm run secret` checks for the usual ways they leak.

> Security model and how to report a vulnerability: see [SECURITY.md](./SECURITY.md).

> Production deployment (systemd, sandbox, regression gate): see [docs/deploy.md](./docs/deploy.md).

## Quick start

```bash
# frontend
git clone https://github.com/glwhappen/assistant-hub.git
cd assistant-hub/web
npm install
npm run dev
```

Requires Node.js 22+ (see `.nvmrc`).

To run the full stack (BFF + sandbox + rooms), also start the backend:

```bash
cd ../server && npm install
HUB_PASSWORD_FILE=../.hub-password node index.mjs
```

The backend needs a reachable pi-web instance (`PI_WEB_URL`, defaults to a local address) and, for sandboxed assistants, `bwrap` plus a Node/pi binary inside the sandbox image path.

## Design

Three things this UI deliberately does differently:

1. **Assistant messages have no bubble.** Replies contain code blocks, tables and tool cards — a bubble makes them cramped. Only *your* messages are bubbles, WeChat-style.
2. **Tool calls are collapsed cards** ("Searched recipe DB · 3 matches · 1.2s"), never raw JSON.
3. **Light theme is the default.** Dark mode is a toggle, not the identity.

Design tokens, breakpoints and component rules live in [docs/design.md](./docs/design.md).

## Assistant format

```yaml
name: Recipe Advisor
slug: cook
avatar: 🍳
tagline: Two things matter about cooking: taste and effort.
model: glm-4.6
thinking: medium
tools: [read, write]
cwd: ./workspaces/cook
---
You are a pragmatic home cook. Never suggest a dish that needs more than one pot.
```

The body after `---` is the persona. See [docs/assistants.md](./docs/assistants.md).

## Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](./CONTRIBUTING.md) first — commits follow Conventional Commits, and UI changes must keep the light theme as default.

If you use an AI coding agent on this repo, point it at [AGENTS.md](./AGENTS.md).

## License

[MIT](./LICENSE)
