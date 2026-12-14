# Contributing

Thanks for being here. This project is small on purpose — read the scope before you build.

## Scope

`SPEC.md` is the single source of truth for requirements. If your idea is not in it, open an issue first; unsolicited feature PRs for out-of-scope things (contacts, voice, multi-tenancy) will be declined.

## Dev setup

```bash
cd web
npm install
npm run dev      # Vite dev server
npm run build    # must pass before you open a PR
```

Node.js 22+ (`.nvmrc`). No `.env` is required for the UI shell.

## Commits

[Conventional Commits](https://www.conventionalcommits.org/): `feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`.
Keep the subject in imperative mood, under 72 characters. One logical change per commit.

## Pull requests

A PR is ready when:

- `npm run build` passes;
- no new console errors (open the page, check the console);
- light theme still looks right, and dark theme is not broken;
- new UI strings exist in **both** `zh-CN` and `en` locale files;
- screenshots are attached for any visual change (desktop **and** mobile width).

## Code style

TypeScript, function components, no class components. Styling is Tailwind + CSS variables — never hard-code a hex color in a component, use the token (`var(--bg)`, `var(--text-2)`, …). Components stay under ~400 lines; extract when they grow.

## i18n

Every user-visible string comes from `src/i18n/locales/*.json`. No literal Chinese or English in JSX. Mock data content is the only exception.

## Accessibility

Keyboard reachable, visible focus ring, click targets ≥40px on mobile, no horizontal scroll at 390px.
