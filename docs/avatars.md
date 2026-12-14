# Avatars

Assistants use an **illustration avatar**: a transparent SVG, not a colored block with a letter.

## Built-in set

`web/public/avatars/` ships six original illustrations (`owl`, `fox`, `bear`, `rabbit`, `frog`, `cat`) plus a `group` avatar. They are drawn for this project and released under the same MIT license — use them, recolor them, or replace them freely.

## How an assistant picks one

```yaml
avatarSrc: /avatars/fox.svg     # preferred: transparent illustration or photo
avatar: 🍳                      # fallback: emoji, used when avatarSrc is absent
className: a2                   # legacy: gradient block, used when both above are absent
```

Resolution order in `components/Avatar.tsx`: `avatarSrc` → `avatar` (emoji) → gradient block.

## Rules

- Transparent PNG/WebP/SVG is the target format. No background plate — the illustration's own outline is the shape.
- Keep the canvas square and the subject centered; the component scales to 132% of the container to offset internal padding.
- Anything a user uploads becomes a local asset under `public/uploads/` and never leaves their deployment.
- **Do not add third-party artwork without a compatible license.** The point of drawing our own set is that this project stays MIT-clean.
