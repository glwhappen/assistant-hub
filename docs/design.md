# Design notes

The visual contract for this project. `SPEC.md` §6 is the summary; this file is the implementation detail. **Changing a token or a rule here means changing `src/styles/tokens.css` in the same PR.**

## Principles

1. Light theme is the default. Dark is a toggle, persisted in `localStorage`.
2. Assistant messages have **no bubble**. User messages do.
3. Tool calls render as collapsed cards, never raw JSON.
4. Restraint: one very light shadow, very light dividers, no gradients-as-decoration, no glassmorphism, no bouncy motion.

## Tokens

| token | light | dark | usage |
|---|---|---|---|
| `--bg` | `#ffffff` | `#16161a` | main pane |
| `--bg-side` | `#f7f7f8` | `#1c1c21` | sidebar |
| `--bg-side-active` | `#e9e9eb` | `#2a2a31` | active / hover row |
| `--text` | `#1a1a1a` | `#ededf0` | body |
| `--text-2` | `#7a7a80` | `#9a9aa2` | secondary |
| `--text-3` | `#a3a3a9` | `#71717a` | tertiary, timestamps |
| `--line` | `rgba(0,0,0,.065)` | `rgba(255,255,255,.08)` | dividers |
| `--mine` | `#e3f5e9` | `#1f3a2c` | own bubble |
| `--accent` | `#07c160` | `#3ddc84` | primary action, online dot |
| `--card` | `#f7f7f8` | `#202026` | card surface |
| `--card-line` | `rgba(0,0,0,.07)` | `rgba(255,255,255,.09)` | card border |
| `--danger` | `#fa5151` | `#ff6b6b` | unread badge, destructive |

## Metrics

- Sidebar 276px (240px at 768–1023px), assistant drawer 300px, message column max 760px.
- Radii: row 11px, avatar 11px, composer 14px, tool card 10px, bubble 12px (corner 4px on the tail side).
- Type: 14px body / 1.65–1.72 line height; 13.5px row name; 12.5px secondary; 11.5px tertiary.
- Avatars: 38px in sidebar, 30px in messages, 22px in the header stack, 56px in the profile.
- Spacing scale: 2 / 4 / 6 / 8 / 12 / 14 / 18 / 22 / 24.

## Responsive

| breakpoint | layout |
|---|---|
| ≥1280px | three columns: sidebar 276 + messages + drawer 300 |
| 1024–1279px | sidebar + messages; drawer becomes an overlay |
| 768–1023px | sidebar 240 + messages |
| <768px | one column: list page ⇄ conversation page with a back button; composer pinned to bottom with `env(safe-area-inset-bottom)` |

Mobile rules: no horizontal scroll, tap targets ≥40px, `100dvh` not `100vh`, `textarea` grows without covering itself.

## Message anatomy

- **Mine**: right-aligned bubble, `--mine`, `white-space: pre-wrap`, max `min(74%, 560px)`.
- **Assistant**: avatar 30px + name (13px semibold) + role hint (11.5px, `--text-3`) on one baseline, body flows below with no background.
- **Consecutive messages from the same sender**: merge — no repeated avatar/name, tighter top margin (6px).
- **Group**: header shows a stacked avatar cluster and "N assistants · M online"; insert a `X joined the discussion` divider when a member starts speaking for the first time in the session.
- **Typing**: three dots, 5px, staggered opacity, 1.3s loop. No bouncing avatar.

## Tool card

One line: status dot + action name + short result summary + elapsed time + chevron. Height 32px when collapsed. Expanded state shows the details in a monospace block, max height 240px with its own scroll.

## Motion

Enter animation 60–120ms ease-out, opacity + 4px translate only. No spring, no stagger longer than 120ms, respect `prefers-reduced-motion`.
