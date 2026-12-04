# proof.md — source format

`proof.md` is plain Markdown with front matter, `## ` sections and `:::` cells. `scripts/render.mjs` turns it into `proof.html`; [fixtures/sample/proof.md](../scripts/fixtures/sample/proof.md) is a complete example.

## Shape

````markdown
---
proof: invoice-reparse
title: Reparse fixes wrong invoice totals
commit: a1b2c3d
base: main @ 9f8e7d6
created: 2026-12-04 17:20
request: "make reparse fix totals without patching the UI"
---

## Changes since last proof
- **C1.3** (run): now shows the test failing at base.

## Claim 1 · Reparse fixes a wrong total without touching the UI
status: ✅ · source: user · quote: "reparse should fix it, never patch the UI"

::: explain
…
:::

## Not claimed
- Totals already exported to accounting are not rewritten.
````

- **Front matter**: `proof` is the `<slug>` (with `commit`, it keys saved comments), `commit` the stamp (`+dirty` when uncommitted), `request` the user's ask, quoted. One `key: value` per line, no comments.
- **Claims** are `## Claim <n> · <one checkable sentence>`, numbered from 1 in order. The line right after is `status: <✅|⚠️|❌> · source: <user|spec: <rule or file>|inferred>`, plus `· quote: "<the user's words>"` when the source is `user`. A claim without a status line renders as ⚠️ inferred.
- **Other `## ` headings** render as plain sections: `Changes since last proof` (only on an update, always first) and `Not claimed` (last).
- **Cells** open with `::: <type> <argument>` on its own line and close with a line holding only `:::`. A `:::` inside a code fence doesn't close the cell. Text between cells becomes a `text` cell.
- **Ids** are assigned by the renderer in document order: `C<claim>.<k>`; cells outside any claim are claim 0 (`C0.1` …). Comments and feedback use them, so don't renumber claims between an update's feedback and its rebuild.

## Cell types

| Type | Argument | Body |
|---|---|---|
| `explain` | none | Markdown: paragraphs, `###` headings, lists, quotes, pipe tables, code fences, `` `code` ``, `**bold**`, links |
| `code` | `path:start-end` | the quoted lines in one fence with a language; line numbers start at `start` |
| `run` | the exact command | its actual output in a ```` ```text ```` fence; optional Markdown before it |
| `request` | `METHOD /path → status` | the request and the response in ```` ```http ```` fences, redacted |
| `screenshot` | path under `assets/`, relative to `proof.md` | one caption line saying what it shows |
| `video` | path under `assets/` (`.mp4`) | one caption line: length and what it shows |
| `diagram` | none | a ```` ```mermaid ```` fence, or an ```` ```svg ```` fence / raw `<svg>` |

## What each cell must hold

- **code**: the file as it is in the stamped tree (the working tree when the stamp is `+dirty`), only the lines that matter (≤ ~30). Follow it with the test that pins the behavior.
- **run**: what you ran, unedited apart from trimming and redaction. For fail-without-change, one cell with both runs, each under a marker line: `--- at base <sha>, test files only ---` and `--- at HEAD <stamp> ---`, where `<stamp>` is the front-matter commit as written (`<sha>+dirty` included). The base run counts only when it fails at the asserted behavior. Output over 30 lines collapses behind "Show all"; keep the lines that prove the claim near the top.
- **request**: `curl -sS -i --max-time 30`, pretty-printed bodies, headers that matter; secrets `‹redacted›`.
- **screenshot**: JPEG, about 1280 px wide or the viewport you tested. Images are inlined into the HTML; past 5 MB in total the renderer downscales them.
- **video**: stays a file beside `proof.html` (`assets/…mp4`), played in place, with a link fallback.
- **Highlighting**: fences tagged ts/tsx/js/jsx/mjs, py, go, rust, java/kotlin, rb, php, sh/bash/zsh/fish, sql, json, yaml, toml, css, html/xml, http, diff or dockerfile are syntax-highlighted at render (no network); a `code` fence without a tag takes its language from the path's extension; `text` and unknown tags stay plain.
- **diagram**: mermaid renders when the panel can reach its CDN, and shows its source otherwise, so keep it readable as text.

## Renderer

`node scripts/render.mjs <P>/proof.md [--out <file>]` → prints the path it wrote. Exit 1 with a line number on a malformed source (unknown cell type, unclosed cell, duplicate claim number). Warnings on stderr name missing images or videos, and screenshot or video paths that aren't relative paths under `assets/` (or that resolve outside it through a symlink), by cell id; the page shows them as missing or invalid instead of dropping the cell, and never links an invalid path. Tests: `node --test skills/proof/scripts/*.test.mjs` from the repo root.

## Feedback message

The page's **Copy feedback** button builds the message the user pastes back; Update reads it in this shape:

```markdown
Feedback on proof `invoice-reparse` @ a1b2c3d

Overall: <general note>

- **Claim 1**: <comment on the claim>
- **C1.3** (run · `pnpm test resolver`): <comment>
- **C1.4** (screenshot · Invoice 42 after reparse, total 120): <comment>
```

The general note comes first, then every commented claim and cell in document order; empty comments are left out. Comments are saved in the browser per proof and commit, when the panel allows it.
