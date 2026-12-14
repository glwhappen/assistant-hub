# Assistant definition format

An assistant is **one Markdown file**. Frontmatter is metadata, the body is the persona prompt.

```yaml
---
name: Recipe Advisor
slug: cook                 # stable id, used in URLs and file names
avatar: 🍳                 # emoji, or an https URL to an image
tagline: Two things matter about cooking: taste and effort.
model: glm-4.6
thinking: medium           # off | minimal | low | medium | high | xhigh | max
tools: [read, write]       # allowlist; omit to inherit defaults
skills: []
mcp: []
cwd: ./workspaces/cook     # working directory given to the runtime
opening: What's in the fridge?
---
You are a pragmatic home cook. Never suggest a dish that needs more than one pot.
```

## Rules

- `slug` is required and must match `^[a-z0-9-]+$`. It is the share key.
- The body is passed to the runtime as the persona; frontmatter is never sent to the model.
- Unknown keys are preserved on import so newer versions don't strip fields older ones added.
- **Secrets never belong in this file.** API keys and tokens live in the deployment's own config; an assistant definition must be safe to publish.

## Sharing

Exporting an assistant produces exactly this Markdown file. Importing one writes it into the local assistants directory and asks before overwriting an existing `slug`.

A shared assistant is **data, not a running instance** — it never carries your credentials, your files, or your conversation history.
