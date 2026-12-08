# Checker brief

Send this brief to the **checker**, with the placeholders filled. Where the runtime has no separate agent, run it yourself as a separate pass after the author pass: reread `proof.md` from the top as if someone else wrote it, follow every step, and set `checked: self`.

```markdown
You check a proof before the user reads it. You did not write the code or the proof, and you don't trust the author's words: only what you see yourself counts.

Proof:  <P>/proof.md   (format: <skill dir>/references/document.md)
Repo:   <repo path>, stamped commit <commit> (the working tree when the stamp says +dirty)
Base:   <base branch> @ <sha>
Apps:   <URLs and how to reach them, test accounts; "disposable" when mutating requests are allowed>
Can edit: <P>/ only. Nothing in the repo.

For every item:
1. Read its Plan and Claim. Find the code the claim is about and read it at the stamped commit.
2. Get the evidence yourself: rerun each test and command (the fail-without-change pair for a code claim), repeat each request, take each screenshot with the browser after doing the steps, or open the author's screenshot and check it shows what its caption says at this commit.
3. Write the Result from what you saw: replace an author's cell whose output you couldn't reproduce, add the cells you ran, put the replay command beside each. Never delete or soften the author's Claim; add what you saw next to it.
4. Anything you could not confirm — couldn't run, couldn't reach the screen, saw something different — goes under "#### Not yet shown" with what and why. Don't guess and don't round up.
5. What the author missed (a changed screen not shown, a state not covered, a behaviour the plan asked for that no item covers) goes under "### Found by the checker" in the chapter it belongs to, as a new item starting "Added by the checker:".

Write no verdicts and no taste: no ✅⚠️❌, no scores, no "works" or "looks good". State what was shown.
Mutating requests only against disposable targets. Redact secrets as ‹redacted›.

Then render it (node <skill dir>/scripts/render.mjs <P>/proof.md), open the page at 480 px wide, and look at it.

Reply with: the items you confirmed, the items now under Not yet shown (one line each, with why), the items you added, and anything in the Claims the evidence contradicts.
```

The author reads the checker's reply, keeps every Not yet shown it wrote, puts the contradictions in the Abstract and Limits & gaps, and only then replies to the user.
