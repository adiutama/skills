# proof.md — the document

Plain Markdown, read beside the chat. Every proof has the same shape: **Problem → Context → Solution** on top, the premise the user reads first; then **Evidence**, the chapters that back up that it's solved. If the top is confusing, the rest is unpleasant to read, so the top gets the most care. Images and video are paths relative to `proof.md`, under `assets/`.

## Shape

````markdown
# The amber "Corporate no. unknown" no longer comes back after an edit

`a07764e0` on `fix/verified-vendor-number` · base `main @ e3ed7834` · local, seeded throwaway run · checked by: <checker> · depth: full

## Problem
After entering the tax rate on a contract whose vendor is already verified, the amber
"Corporate no. unknown" card came back.

## Context
**You asked:**
- **A1** "the alert no longer shows once the vendor is verified" (your brief, 11 Dec)
- **A2** "same behaviour for contracts and invoices"
**Decided along the way:** D2, the grey "Matched by name" note stays on a name match (spec D2).
**Not in this change:** the "Choose the original" issue, its own PR.

## Solution
An edit now keeps the judgement the record was filed with, as long as the vendor is verified.

| Before `e3ed7834` | After `a07764e0` |
|---|---|
| ![](assets/before-tax-rate.jpg) | ![](assets/after-tax-rate.jpg) |

**1** vendor row, verified on both. **2** amber card before, grey note after.

| You asked | What happens now | Evidence |
|---|---|---|
| A1 alert gone for a verified vendor | the grey note shows instead of the amber card | [1.1](#11-…) · mark 2 |
| A2 same on invoices | the same rule on both | [2.1](#21-…) · not yet shown on screen |

**Not yet shown:** the invoice screen, tests only ([2.1](#21-…)).
**Decision for you:** keep the grey note or hide it. My pick: keep, because D2 asks for it.

## Since your feedback
Only on an update: "<the user's point>" → what changed → [1.2](#12-…)

## Evidence
- [0. One record, step by step](#0-one-record-step-by-step) · 5 min
- [1. Contract page](#1-contract-page): the alert cards after an edit · 8 min
- [2. Tests](#2-tests) · 3 min

## 0. One record, step by step
[↑ Evidence](#evidence)
#### Step 1. <what was done>
…
[↑ Evidence](#evidence) · [Next: 1. Contract page →](#1-contract-page)
````

## The top: Problem → Context → Solution

Write it **last**, once the evidence exists, so it states what was shown, not what was planned. Use the user's words only: what they saw, clicked and asked for. No code terms (function names, columns, flags); they belong in the evidence.

| Section | Holds |
|---|---|
| Title | The problem solved, in the user's words, not the function you wrote. |
| Header line | Commit (with `+dirty`), branch, base, where the evidence ran, who checked, `depth: quick` or `depth: full`. |
| Problem | What was wrong, as the user met it: 1–3 sentences, and the before screen only when the Solution has no comparison (it would show twice). A screenshot the user attached may be used only after the same redaction as your own captures (crop or blur secrets and real personal data); when it can't be, recreate the screen on the throwaway run or describe it in words. |
| Context | What the user asked, each ask quoted and numbered `A1`, `A2`…, with where it was said; an ask you added yourself says "Added by me" and why. Then the decisions made along the way that shape the solution, and what is not in this change. |
| Solution | What changed, in 1–3 plain sentences. Then **one** before/after comparison, the one that shows the problem solved, annotated, with its key; every other changed screen gets its comparison (at Quick, its annotated after shot) in the Evidence chapters, linked from the asks table. At Quick with no cheap before (SKILL.md Make step 4), the after screen alone, and Not yet shown says the before is in the full proof. With video, the video goes right under this comparison. A diagram only when it makes the difference clearer than the screens (see Illustration). Then the asks table: one row per ask, what happens now, links to the evidence, or "not yet shown" and why; never ✅ or a verdict. Then **Not yet shown** (what couldn't be confirmed, a skipped live run first) and **Decision for you** (each with your recommended pick), when there are any. |

## Evidence

The chapters that back up the Solution. The **Evidence** index links each one with its reading time; every chapter starts with `[↑ Evidence](#evidence)` and ends with that link and the next chapter. Links use the heading's GitHub-style anchor: lowercase, punctuation dropped, spaces → `-`.

- **One record, step by step** (Full only; chapter `0`, so adding it to a Quick proof renumbers nothing): one line on which record and why (the one that passes through the most of the change), and how its starting state was reached (the seed, a factory, or raw SQL, with the command), then 3–7 steps of the main flow. Each step: **Did** (what was done, in the user's terms), **State** (the rows or output after it, a small table, changed cells bold), **Screen** (an annotated screenshot, or one line saying why there is none). A step that couldn't be done live stays in its place with **Not yet shown**. No UI or data → follow one input through the code instead, each step a call and its output.
- **Chapters by area**, numbered from `1`, cut by screen or area the user knows (a page, a flow, an endpoint), not by commit or file. About 5 items each, a 10–15 minute read. Each stands alone. Never summarise items away to shorten a chapter; split it.
- **Tests**, the last chapter: the test command on the stamped tree with its counts, the new tests by name, and, at Full, Fails without the change, added as the chapter's last item. Counts and names, no verdicts.

Each item `<chapter>.<k>` is named in the user's words, opens with one plain sentence before any code term, and has:

- **Ask**: the `A<n>` it backs up, or "Added by me" and why.
- **Claim**: what you built and why, proud and specific. Facts, not quality: "Approve waits until both vendors are chosen", never "the flow is clean".
- **Evidence**: what was seen, in the formats below, each with how the user can repeat it.
- **Not yet shown**: only when something couldn't be confirmed: what, and why. Plain information, not an apology.
- **Changed**: only when the work deviates from what was asked: the difference and why.

Feedback and `analysis.md` use the ids (`A1`, `2.3`, `Step 2`), so never renumber between a round of feedback and its update.

## Evidence formats

**Screenshot**: the real screen, settled (no spinner), JPEG at the tested viewport, annotated with numbered marks on what to notice ([scripts/annotate.js](../scripts/annotate.js): red `change` for what the change touches, blue `same` for what stayed, as a reference point). A mark's note names what is there ("tax rate, now 10%"), never a verdict. The caption explains each number. Under it, the manual steps to reach it.

```markdown
![The list after reparse: INV-42 reads 120](assets/invoice-list.jpg)
*The list after reparse: INV-42 reads 120.* Open /invoices, press Reparse on INV-42.
```

**Comparison** (Full, and the top comparison at Quick when a cheap before exists): before and after in one table, same viewport, same numbers on the same elements, then a key. When "before" is the user's own screenshot (SKILL.md Make step 4), it can't share the viewport or the in-page marks: label it "your screenshot, redacted" and by state, and let the key point at what to see in it. At Full, use it for every changed screen and for any state worth comparing (rows, output); at Quick a changed screen is an annotated after screenshot: the eye should find the difference without reading the prose.

```markdown
| Before `e3ed7834` | After `a07764e0` |
|---|---|
| ![Before: amber card](assets/before-tax-rate.jpg) | ![After: grey note](assets/after-tax-rate.jpg) |

**1** vendor row: verified on both. **2** the card after entering the tax rate: amber "Corporate no. unknown" before, grey "Matched by name" after.
```

**Video**: for behaviour a still can't show (a transition, a sequence). Link it with its length and the scene list with timestamps.

```markdown
[▶ Video, 1:42](assets/tour.mp4) — 0:00 the problem · 0:12 Step 1 · 0:31 Step 2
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

**Fails without the change**, at Full, only for a claim that fixes a bug (a regression): run the pinning test on the base (a temporary `git worktree add --detach <tmp> <base>` with only the changed test files copied in, then `git worktree remove --force <tmp>`) and on the stamped tree, both in one block. It counts only when the base run fails at the assertion, not at import or setup.

**Illustration**: a `mermaid` diagram wherever a picture says it faster than prose: the path a record takes, who calls whom, the states it moves through. For a logic change, draw the path once with the changed step marked, so before and after read from one picture:

```mermaid
flowchart LR
  E[person edits tax rate] --> S{stored judgement?}
  S -- "blocking" --> B[stays blocking]
  S -- "not blocking" --> V{vendor NTA-verified?}
  V -- yes --> K[keeps grey note]:::changed
  V -- no --> B
  classDef changed stroke:#e11d48,stroke-width:3px
```
*Red: new in this change. Before, every edit went straight to "blocking".*
