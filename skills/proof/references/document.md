# proof.md — the document

Plain Markdown, read beside the chat. Every proof has the same structure, so the user always knows where to look. Images and video are paths relative to `proof.md`, under `assets/`.

## Structure

````markdown
# Reparse fixes wrong invoice totals

`a1b2c3d` on `fix/invoice-reparse-totals` · base `main @ 9f8e7d6` · local, seeded throwaway run · checked by: <checker> · level: medium

## Index
- [Abstract](#abstract)
- [Walkthrough](#walkthrough)
- [1. Invoice page](#1-invoice-page) — the detail and list screens after a reparse · 12 min
- [2. Reparse API](#2-reparse-api) — … · 8 min

## Abstract
2–4 sentences: where the work ended up, and what is still open.

## Since your feedback
Only on an update: "<the user's point>" → what changed → [1.2](#12-…)

## Walkthrough
### The idea
### One record, step by step
#### Step 1. <what was done>
### Where it shows
### The rules
### Not in this change
### Proof it runs

## 1. Invoice page
[↑ Index](#index)

### Screens
### 1.1 Reparse fixes a wrong total
**Plan** · **Claim** · **Evidence** · **Not yet shown** · **Changed**
### Limits & gaps

[↑ Index](#index) · [Next: 2. Reparse API →](#2-reparse-api)
````

- **Header line**: commit (with `+dirty`), branch, base, where the evidence ran, who checked, level. At `full`, the video goes right under it.
- **Index** links every chapter with one line on what it covers and the reading time. Every chapter starts with `[↑ Index](#index)` and ends with a link back and a link to the next chapter. Links use the heading's GitHub-style anchor: lowercase, punctuation dropped, spaces → `-`.
- **Ids.** Items are `<chapter>.<k>`, steps `Step <n>`. Feedback and `analysis.md` use these ids, so never renumber between a round of feedback and its update.

## Walkthrough

At `medium` and `full`: the change in one sitting, before the chapters. It links into them; it never replaces them.

| Section | Holds |
|---|---|
| The idea | The core change on a tiny example: **Before** and **After**, each a small table (2–5 rows) with one line under it. Bold what differs in After. |
| One record, step by step | One line on which record and why (the one that passes through the most rules), then 3–7 steps of the main flow. No UI or data → follow one input through the code instead, each step a call and its output. |
| Where it shows | A screenshot per screen the change touches, one caption line each. |
| The rules | One short paragraph per rule the change makes, each linked to the item that proves it. |
| Not in this change | What was left out, plainly, each linked to its item or gap. |
| Proof it runs | The test command on the stamped tree with its counts, the new tests by name. Counts and names, no verdicts. |

Each step has: **Did** (what was done, in the user's terms), **State** (the rows or output after it, a small table, changed cells bold), **Rule** (the rule that fired, linked to its item), **Screen** (a screenshot, or one line saying why there is none). A step that couldn't be done live stays in its place with **Not yet shown**, so the walk is never silently shorter.

## Chapters

Cut by screen or area the user knows (a page, a flow, an endpoint), not by commit or file. About 5 items each, a 10–15 minute read, so the user can read one per sitting. Each chapter stands alone. Never summarise items away to shorten a chapter; split it.

**Screens** opens the chapter: every changed screen in each state that matters (empty, filled, error, narrow width), each with one caption line. Screens carry most of the review.

## Items

Name each item in the user's words: the thing they asked for, not the function you wrote.

- **Plan**: the agreement, quoted, with where it was decided (message, date, spec rule). "Added by me:" with why for your own additions.
- **Claim**: what you built and why, proud and specific. Facts, not quality: "Approve waits until both vendors are chosen", never "the flow is clean".
- **Evidence**: what was seen, in the formats below, each with how the user can repeat it.
- **Not yet shown**: only when something couldn't be confirmed: what, and why. Plain information, not an apology.
- **Changed**: only when the work deviates from the plan: the difference and why.

## Evidence formats

**Screenshot**: the real screen, settled (no spinner), JPEG at the tested viewport, a caption saying what to notice. Under it, the manual steps to reach it.

```markdown
![The list after reparse: INV-42 reads 120](assets/invoice-list.jpg)
*The list after reparse: INV-42 reads 120.* Open /invoices, press Reparse on INV-42.
```

**Video**: for behaviour a still can't show (a transition, a sequence). Link it with its length and the scene list with timestamps.

```markdown
[▶ Walkthrough video, 1:42](assets/tour.mp4) — 0:00 the idea · 0:12 Step 1 · 0:31 Step 2
```

**Code snippet**: a link to `path:start-end` in the stamped tree, then only the lines that matter (≤ ~30) in a fenced block with its language, a comment on the line that matters, and the test that pins it. Show a change as a `diff` block.

````markdown
[src/invoice/total.ts:12-24](/abs/repo/src/invoice/total.ts:12)
```ts
export function total(lines: Line[]) {
  return lines.reduce((sum, l) => sum + resolvePrice(l), 0) // the shared resolver, also used by the list
}
```
Pinned by `total.test.ts › applies the bundle discount`.
````

**Command or request**: the exact command as run (runnable as written, no placeholders), then its output, trimmed not edited. Requests use `curl -sS -i`, secrets `‹redacted›`.

````markdown
```console
$ npm test -- total
✓ applies the bundle discount (3 ms)
Tests: 14 passed, 14 total
```
````

**Fails without the change**, only for a claim that fixes a bug (a regression): run the pinning test on the base (a temporary `git worktree add --detach <tmp> <base>` with only the changed test files copied in, then `git worktree remove --force <tmp>`) and on the stamped tree, both in one block. It counts only when the base run fails at the assertion, not at import or setup.

**Diagram**: a `mermaid` block when the flow is easier seen than read.
