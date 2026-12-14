# Security Policy

## Reporting a vulnerability

**Please do not open a public issue for security problems.**

Email the maintainer instead (address in `git log -1 --format=%ae`), or open a private security advisory
on the hosting platform. Include:

- what you can do that you shouldn't be able to
- the exact request / command and its output
- the commit you tested

We aim to acknowledge within 72 hours. There is no bug bounty — this is a small project.

## What this project does and does not protect

Read [SPEC.md §14](./SPEC.md) before assuming isolation. The short version:

- **Sandboxed assistants are file-system isolated, not secret-isolated.** `pi` needs model credentials to
  call the model; its `bash` tool shares the mount namespace. Without the credential proxy
  (`server/credential-proxy.mjs`), a sandboxed assistant with `bash` can read the real key.
- **Keep the administrator password private.** Password-only login grants administrator access, which may
  include host tools. Regular user accounts have separate sessions and restricted permissions.
- **Quotas are advisory, not enforcing-by-construction.** They are checked before each turn against
  already-recorded spend, so one allowed turn can still overshoot the cap.

## If you think a credential leaked

If a credential appears in source control or runtime output:

1. **Rotate the key first.** Revoke it at the provider and issue a new one. Cleaning history before rotating
   leaves the live key exposed.
2. Update `/root/.pi/agent/auth.json` (or wherever the host stores it) with the new key.
3. Restart the service so the credential proxy picks it up: `systemctl restart assistant-hub-site`.
4. Remove the tracked copy and confirm the guard passes: `cd web && npm run secret` — it must print `6/6 passed`.
5. Only if history actually contains the real key, and you control every clone, decide whether to rewrite
   history with `git filter-repo`. Never rewrite and force-push a repo other people have cloned without
   telling them.

## Automated guard

`npm run secret` (in `web/`) checks six things and is part of `release.sh`:

| Check | What it catches |
|---|---|
| `.gitignore` covers credential paths | someone removing the ignore rule |
| Working-tree credential files are ignored | a new assistant folder not covered by the pattern |
| No credential files are git-tracked | `git add -A` sweeping one in |
| HEAD tree has no `sk-` plaintext | the leak reaching the pushed tree |
| Sandbox agent dir is outside `sandboxDir` | `/work` exposing credentials again |
| Sandbox child env is tightened | `process.env` being passed through to the sandbox |

## Supported versions

Only the `main` branch. This project is pre-1.0 and does not backport fixes.
