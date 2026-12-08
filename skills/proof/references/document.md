# proof.md — the document

`proof.md` is Markdown with front matter, fixed headings and `:::` cells. `scripts/render.mjs` turns it into one offline `proof.html`; [fixtures/sample/proof.md](../scripts/fixtures/sample/proof.md) is a complete example with two chapters.

## Shape

````markdown
---
proof: invoice-reparse
title: Reparse fixes wrong invoice totals
commit: a1b2c3d
branch: fix/invoice-reparse-totals
base: main @ 9f8e7d6
environment: local · node 22 · postgres 16 (seeded, disposable)
checked: <who checked> | self
level: medium
video: assets/tour.mp4
---

## Abstract
2–4 sentences: where the work ended up, and what is still open.

## Since your feedback
- "<the user's point>" → what changed → [1.2](#item-1-2)

## 1. Invoice page
covers: the invoice detail and list screens after a reparse
at: 0:00

### Screens
::: screenshot assets/invoice-list.jpg
The list after reparse: INV-42 reads 120.
:::

### 1.1 Reparse fixes a wrong total
#### Plan
#### Claim
#### Result
#### Not yet shown
#### changed:

### Found by the checker
### 1.3 …

### Limits & gaps
- …
````

- **Front matter.** `proof` is the slug and, with `commit`, keys saved comments. `checked` is who verified the Results (`self` renders as "self-checked"; missing renders as "not checked yet"). `level` is `min`, `medium` or `full` (the CLI's `--level` wins). `video` is the narrated tour for `full`. One `key: value` per line.
- **Headings are structure.** `## Abstract`, `## Since your feedback` (only on an update) and `## <n>. <title>` chapters; inside a chapter `### Screens`, `### <n>.<k> <title>` items, `### Found by the checker`, `### Limits & gaps`; inside an item `#### Plan`, `#### Claim`, `#### Result`, `#### Not yet shown`, `#### changed:`. Any other `##`–`####` heading is an error, so use bold text for headings inside prose. A `# ` line is ignored: the renderer builds the index.
- **Chapter lines.** Right under the chapter heading: `covers:` (one line on what the chapter covers; it is also the slide's line), `minutes:` (optional; otherwise estimated from words and screens), `at:` (the chapter's start in the tour video, `m:ss`).
- **Ids.** Items are numbered `<chapter>.<k>`; the renderer refuses an item numbered for another chapter and any duplicate. Feedback, `analysis.md` and `progress.md` use these ids, so never renumber between a round of feedback and its rebuild.
- **Prose** is plain Markdown at full width: paragraphs, lists, quotes, tables, links, fenced code. Images (`![alt](assets/x.jpg)`) follow the asset rules below.

## Chapters

Cut chapters by screen or area the user knows (a page, a flow, an endpoint), not by commit or file. About 5 items each, a 10–15 minute read, so the user can read one per sitting. Each chapter stands alone: name what it needs instead of pointing back to earlier chapters. The user reads all of it; don't summarise items away to make a chapter shorter, split it instead.

**Screens** holds the chapter's key screenshots, each with one line saying what it shows. Show every changed screen in each state that matters (empty, filled, error, read-only, narrow width) — screens carry most of the review. The first two become the chapter's slide.

## Items

Name each item in the user's words: the thing they asked for, not the function you wrote.

### Plan

The agreement, quoted, with where it was decided: the user's message (link or date), the spec rule, the decision. An item you added yourself starts "Added by me:" with why. An item the checker added starts "Added by the checker:".

### Claim

The author's voice: what you built and why, proud and specific. Name the choice you made and the reason; when code explains it, show it before → after (a `code` cell or a `diff` run) with the reason in one line. Claim facts, not quality: "Approve waits until both vendors are chosen", never "the flow is clean".

### Result

What the checker saw itself, never the author's report of it. Each piece of evidence is a cell with its replay beside it, so the user can repeat it: a command that runs as written (no `<placeholder>`, no session id; the renderer warns on one), or numbered manual steps for a screen.

| Evidence | Holds |
|---|---|
| screenshot | the real screen after the steps, settled (no spinner); a caption saying what it shows; taken or looked at by the checker |
| run | the exact command and its output, trimmed, not edited; long output collapses after 30 lines, so keep the lines that matter near the top |
| request | `curl -sS -i --max-time 30`, the request and the response, pretty-printed body, secrets `‹redacted›` |
| code | the file at `path:start-end` as it is in the stamped tree, only the lines that matter (≤ ~30), followed by the test that pins it |
| diagram | a mermaid or svg fence; mermaid is shown as highlighted source, so keep it readable as text |
| video | `assets/…mp4`, for behaviour a still can't show (a transition, a sequence) |

- **Stamped tree.** Code, runs and screenshots come from the commit in the front matter (the working tree when it says `+dirty`).
- **Fail without the change** for a code claim: add a temporary worktree at the merge-base outside the repo folder (`git worktree add --detach <tmp dir> <base sha>`), copy only the changed test files into it from the stamped tree, run the pinning test there, and remove it with `git worktree remove --force <tmp dir>` (a plain remove refuses a checkout with changed files); then run the test on the stamped tree. Both runs go in one run cell under `--- at base <sha>, test files only ---` and `--- at HEAD <stamp> ---`. The base run counts only when it fails at the asserted behaviour; a pass, or a failure before the assertion (import, setup, compile), means the test doesn't pin the change, and the item goes to Not yet shown unless other evidence shows it. When the test can't exist at the base, say why.

### Not yet shown

Only when something couldn't be confirmed: what exactly, and why (not run, no data, the check showed something else, no way to reach the screen). Plain information, not an apology. It is rendered as a marked box and counted in the index.

### changed:

Only when the work deviates from the plan: the difference and why.

## Limits & gaps

The chapter's open points in plain words: Not yet shown items, known edge cases left out, what the user should try themselves. Repeat the important ones in the Abstract.

## Cells

A cell opens with `::: <type> <argument>` on its own line and closes with a line holding only `:::`; a `:::` or a heading inside a code fence doesn't count.

| Type | Argument | Body |
|---|---|---|
| `code` | `path:start-end` | one fence; untagged fences take the language from the path; lines are numbered from `start` |
| `run` | the exact command | the output in a fence (`text`, or `diff` for a diff) and optional prose |
| `request` | `METHOD /path → status` | the request and the response in `http` fences |
| `screenshot` | `assets/<file>` | one caption line |
| `video` | `assets/<file>.mp4` | one caption line: length and what it shows |
| `diagram` | none | a `mermaid` or `svg` fence |

Fenced code anywhere is highlighted with Shiki at render time (ts, tsx, js, py, go, rust, java, kotlin, rb, php, sh, fish, sql, json, yaml, toml, css, html, xml, http, diff, dockerfile, mermaid, and more); `text` and unknown tags stay plain.

## Assets

Screenshots and images are paths relative to `proof.md` under `assets/` and are inlined into the HTML (past 5 MB in total the renderer downscales them). A video stays a file beside `proof.html`. Names may contain spaces (a macOS screenshot name such as `CleanShot 2026-12-07 at 00.51.46.png` works as is); in a Markdown image, wrap such a path in angle brackets, `![alt](<assets/a b.png>)`. A path outside `assets/`, a URL, or a file symlinked out of `assets/` renders as an invalid path and is never linked. Save screenshots as JPEG, about the viewport you tested.

## Renderer

`node scripts/render.mjs <P>/proof.md [--out <file>] [--level min|medium|full]` prints the path it wrote. It exits 1 with a line number on a malformed source and prints warnings (missing or invalid assets, `full` without a video, a run or request replay holding a `<placeholder>`) on stderr; the page shows those as missing instead of dropping them, and `full` without a video as a Not yet shown tour above the slides. It reads `progress.md` beside `proof.md` for the read marks (`- chapter <n>: read <date>`). Tests: `node --test 'skills/proof/scripts/*.test.mjs'` from the repo root.

## Comment boxes

Feedback normally comes through the chat. As a second path, each item and chapter has a small Comment button, and the index a note on the whole proof; once any comment exists a bar offers **Copy feedback**, which builds this message for the user to paste:

```markdown
Feedback on proof `invoice-reparse` @ a1b2c3d

Overall: <note on the whole proof>

- **1.2** (The list shows the new total without a reload): <comment>
- **Chapter 2** (Reparse API): <comment>
```

Comments are saved in the browser per proof and commit. A pasted message is feedback like any other: record it as in Record (SKILL.md), each point word for word into `feedback.md`. When recording was off it turns it on, and it stays on until the user says a bare "done" or `analyse`; analyse nothing before `analyse`.
