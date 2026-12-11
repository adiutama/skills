# proof.md — the document

`proof.md` is Markdown with front matter, fixed headings and `:::` cells. `scripts/render.mjs` turns it into one offline `proof.html`: the walkthrough on top (levels `medium` and `full`), then the index and the chapters. [fixtures/sample/proof.md](../scripts/fixtures/sample/proof.md) is a complete example: a three-step walkthrough and two chapters.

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

## Walkthrough
### The idea
#### Before
#### After
#### What it means
### One record, step by step
#### 1. <what was done>
at: 0:12
##### Did
##### State
##### Rule
##### Screen
##### Not yet shown
### Where it shows
### The rules
#### <rule>
### Not in this change
### Proof it runs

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

- **Front matter.** `proof` is the slug and, with `commit`, keys saved comments. `checked` is who verified the Results and the steps (`self` renders as "self-checked"; missing renders as "not checked yet"). `level` is `min`, `medium` or `full` (the CLI's `--level` wins). `video` is the narrated walkthrough for `full`. One `key: value` per line.
- **Headings are structure.** `## Abstract`, `## Since your feedback` (only on an update), `## Walkthrough` and `## <n>. <title>` chapters; the walkthrough's headings are in [Walkthrough](#walkthrough); inside a chapter `### Screens`, `### <n>.<k> <title>` items, `### Found by the checker`, `### Limits & gaps`; inside an item `#### Plan`, `#### Claim`, `#### Result`, `#### Not yet shown`, `#### changed:`. Any other `##`–`#####` heading is an error, so use bold text for headings inside prose. A `# ` line is ignored: the renderer builds the index.
- **Chapter lines.** Right under the chapter heading: `covers:` (one line on what the chapter covers, shown in the index), `minutes:` (optional; otherwise estimated from words and screens), `at:` (optional: where the video shows this chapter, `m:ss`).
- **Ids.** Items are numbered `<chapter>.<k>`, steps `<n>` from 1; the renderer refuses an item numbered for another chapter, a step out of order and any duplicate. Feedback, `analysis.md` and `progress.md` use these ids (`1.2`, `Step 2`), so never renumber between a round of feedback and its rebuild.
- **Links** into the page use its anchors: `#item-<n>-<k>`, `#ch-<n>`, `#step-<n>`, `#walkthrough`, `#index`. A link to an anchor the page lacks is a warning.
- **Prose** is plain Markdown at full width: paragraphs, lists, quotes, tables, links, fenced code. Images (`![alt](assets/x.jpg)`) follow the asset rules below.

## Walkthrough

The top of the page at `medium` and `full`: the change in one sitting, before the chapters. It links into them for the detail; it never replaces them. Six sections, all required, in this order:

| Section | Holds |
|---|---|
| `### The idea` | The one core change on a tiny worked example: `#### Before` and `#### After`, each a few rows or values (a small table, 2–5 rows) with one line under it; `#### What it means` (optional), one line. Mark what differs in After as `==value==`. |
| `### One record, step by step` | One line on which record and why, then the steps (below). For work with no UI or data, follow one input through the code: `### One input, step by step`, each step a call, its output as state. |
| `### Where it shows` | A `screenshot` cell per screen the change touches, one caption line each; rendered as a gallery. No screen → one line saying so. |
| `### The rules` | One `#### <rule>` card per rule the change makes: the rule in one or two sentences, and a link to the item that proves it (`[1.2](#item-1-2)`) or its chapter. A card without one is an error. |
| `### Not in this change` | What was left out, plainly, each linked to its item or gap. |
| `### Proof it runs` | The suite on the exact tree (command, counts), the new tests, who checked, the review record; each linked into the chapters. Counts and names, no verdicts. |

### Steps

`#### <n>. <what was done>` (numbered from 1, a few words), optional `at: m:ss` under it for the video, then these parts:

| Part | Holds |
|---|---|
| `##### Did` | What was done in the live run, in the user's terms ("Approved January's invoice on its page"). |
| `##### State` | The state after the step, read from the live run: one or more `state` cells (the rows, the audit events, the output). Mark each changed cell `==value==`; a new row has every cell marked. |
| `##### Rule` | The rule that fired, in one or two sentences, linked to the item that proves it. |
| `##### Screen` | A `screenshot` cell of the screen after the step; or, when the step has no screen, one line saying why ("shown in step 6's screenshot", "an API call"). |
| `##### Not yet shown` | Only when the step could not be done or confirmed live: what, why, and the tests that cover it. State and Screen may then be left out. |

**Pick the record** that passes through the most of the change's rules, so one walk shows most of them; say in the section's first line which record and why. Seed it in the live run ([live-run.md](live-run.md)); never a real customer's record. Keep to the main flow: 3–7 steps. A step that couldn't be done live stays in its place with Not yet shown, so the walk is not silently shorter than the flow.

Rendered without JS, the steps are one numbered list; with JS, one step at a time with step chips and Back / Next.

## Chapters

Cut chapters by screen or area the user knows (a page, a flow, an endpoint), not by commit or file. About 5 items each, a 10–15 minute read, so the user can read one per sitting. Each chapter stands alone: name what it needs instead of pointing back to earlier chapters. The user reads all of it; don't summarise items away to make a chapter shorter, split it instead.

**Screens** holds the chapter's key screenshots, each with one line saying what it shows. Show every changed screen in each state that matters (empty, filled, error, read-only, narrow width) — screens carry most of the review.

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
| state | the rows, audit events or output after a step, read from the live run as a small table: only the columns that matter, changed cells `==marked==`, secrets `‹redacted›`; the read query as the replay in the text under it, reading `<P>/live/run.md` first so it runs on any fresh run ([live-run.md § Use it](live-run.md#use-it)) |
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
| `state` | what was read (`invoices after step 2`) | one or more Markdown tables, optional prose (the read query) |
| `video` | `assets/<file>.mp4` | one caption line: length and what it shows |
| `diagram` | none | a `mermaid` or `svg` fence |

Fenced code anywhere is highlighted at render time, with no script in the page, for these tags and their usual aliases: ts, tsx, js, py, go, rust, java, kotlin, rb, php, sh, bash, shell, sql, json, yaml, toml, ini, css, html, xml, http, diff, dockerfile, markdown. `text` and any other tag (fish, mermaid, …) stay plain.

## Assets

Screenshots and images are paths relative to `proof.md` under `assets/` and are inlined into the HTML (past 5 MB in total the renderer downscales them). A video stays a file beside `proof.html`. Names may contain spaces (a macOS screenshot name such as `CleanShot 2026-12-07 at 00.51.46.png` works as is); in a Markdown image, wrap such a path in angle brackets, `![alt](<assets/a b.png>)`. A path outside `assets/`, a URL, or a file symlinked out of `assets/` renders as an invalid path and is never linked. Save screenshots as JPEG, about the viewport you tested.

## Renderer

`node scripts/render.mjs <P>/proof.md [--out <file>] [--level min|medium|full]` prints the path it wrote. It exits 1 with a line number on a malformed source (a walkthrough section missing or out of order, a step without its parts, a rule card that links nowhere) and prints warnings (missing or invalid assets, `medium` or `full` without a walkthrough, `full` without a video, a run or request replay holding a `<placeholder>`, a state column named like a secret holding a value, a link to an anchor the page lacks) on stderr; the page shows those as missing instead of dropping them: a missing walkthrough or video is a Not yet shown box in its place. It reads `progress.md` beside `proof.md` for the read marks (`- chapter <n>: read <date>`). Tests: `node --test 'skills/proof/scripts/*.test.mjs'` from the repo root.

## Comment boxes

Feedback normally comes through the chat. As a second path, each item, chapter and walkthrough step has a small Comment button (and one for the walkthrough as a whole), and the index a note on the whole proof; once any comment exists a bar offers **Copy feedback**, which builds this message for the user to paste:

```markdown
Feedback on proof `invoice-reparse` @ a1b2c3d

Overall: <note on the whole proof>

- **1.2** (The list shows the new total without a reload): <comment>
- **Chapter 2** (Reparse API): <comment>
- **Step 2** (Press Reparse): <comment>
```

Comments are saved in the browser per proof and commit. A pasted message is feedback like any other: record it as in Record (SKILL.md), each point word for word into `feedback.md`. When recording was off it turns it on, and it stays on until the user says a bare "done" or `analyse`; analyse nothing before `analyse`.
