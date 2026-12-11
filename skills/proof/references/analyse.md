# Analyse

Input: every point in `<P>/feedback.md`, plus each Not yet shown and Changed in the proof, including the Solution's Not yet shown block. Output: `<P>/analysis.md`, using the proof's ask, chapter and item ids.

## 1. Class each point

| Class | The point | Example |
|---|---|---|
| **fact** | says behaviour or logic is wrong, or looks suspicious | "the duplicate alert here says something different, I suspect the logic is inconsistent" |
| **decision** | questions a choice made earlier | "why force Tokyo time? let the browser decide" |
| **taste** | is about look, words or layout | "the approve section padding is wrong" |

Unclear → treat it as a fact first; a fact that turns out intended becomes a decision.

## 2. Answer by class

- **fact** → investigate: read the code, rerun, reproduce on the screen. Answer with a new evidence cell either way: the user is right (show the bug, propose the fix) or the behaviour holds (the code and a test showing it is intended, and why).
- **decision** → show where it was decided: who, when, why, and the trade-off, quoting the message or spec rule. Then let the user decide again; give your recommended pick.
- **taste** → propose a concrete change (before → after, a mock or a screenshot of the proposal when it is visual). Mention only hard constraints (a rule in the spec, an accessibility minimum); don't argue for the current look.

## 3. Challenge the instruction

If a point conflicts with another agreement, with the evidence, or with the user's own rules, say so with the proof (the earlier message, the spec rule, the test) and ask which wins. Never apply a conflicting point silently. If an instruction doesn't make sense to you, say why instead of carrying it out.

## 4. Write analysis.md

````markdown
# Analysis — <proof title> @ <commit>

## Decisions for you
1. **#4 → 1.3** <the question>. Recommended: <pick>, because <why>. Other: <option> (<cost>).

## Points
### #1 · 1.2 · fact
> "<the user's words>"
<what you found> — evidence:
```console
$ <the command as run>
<its output>
```
Proposed: <fix, or "none: it holds because …">

### #5 · Chapter 2 · taste
> "…"
Proposed: <change>. Constraint: <only if hard>.
````

The evidence uses the formats of document.md so it can move into the proof on the next Update; screenshots go in `<P>/assets/` like the proof's.

Reply with 2–3 lines: how many points per class, the decisions waiting for the user, and the link.
