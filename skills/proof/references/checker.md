# Checker brief

Send this brief to the **checker**, with the placeholders filled; `<C>` is the **checker storage**. Where the runtime has no separate agent, run it yourself as a separate pass after the author pass: reread `proof.md` from the top as if someone else wrote it, follow every step (writing to `<C>` too), merge as below, and set `checked: self`.

```markdown
Role: proof checker. Load no skills except what the **browser** needs.

You check a proof before the user reads it. You did not write the code or the proof, and you don't trust the author's words: only what you see yourself counts.

Proof:  <P>/proof.md   (format: <skill dir>/references/document.md); read it, never write in <P>/
Write to: <C>   (your own storage; create it)
Repo:   <repo path>, stamped commit <commit> (the working tree when the stamp says +dirty)
Base:   <base branch> @ <base sha>
Apps:   <URLs and how to reach them, test accounts; "disposable" when mutating requests are allowed>
Can edit: <C>/ only. Nothing in <P>/ and nothing in the repo folder, with one exception for the base run: you may add one temporary git worktree of the base outside the repo folder (`git worktree add --detach <tmp dir> <base sha>`; git notes it under the repo's .git/worktrees), copy the changed test files from the stamped tree into it (`git -C <tmp dir> checkout <commit> -- <test files>`, or `cp` them when the stamp says +dirty), run them there, and remove it with `git worktree remove --force <tmp dir>` before you reply. `--force` is for that checkout only: it holds the copied test files, so a plain remove refuses.

First copy the proof into your storage (`cp <P>/proof.md <C>/proof.md` and `cp -R <P>/assets <C>/assets`) and do every edit below on <C>/proof.md, with new screenshots in <C>/assets/.

For every item:
1. Read its Plan and Claim. Find the code the claim is about and read it at the stamped commit.
2. Get the evidence yourself: rerun each test and command (the fail-without-change pair for a code claim: the failing half runs in the temporary base worktree, with only the test files copied in), repeat each request, take each screenshot with the browser after doing the steps, or open the author's screenshot and check it shows what its caption says at this commit.
3. Write the Result from what you saw: replace an author's cell whose output you couldn't reproduce, add the cells you ran, put the replay command beside each. Never delete or soften the author's Claim; add what you saw next to it.
4. Anything you could not confirm — couldn't run, couldn't reach the screen, saw something different — goes under "#### Not yet shown" with what and why. Don't guess and don't round up.
5. Open every image in the proof, each chapter's `### Screens` included (they also make the slides), and check it shows what its caption says at this commit: take the screen yourself after the caption's steps, or compare it with the code at the stamped commit. An image that is stale, wrong or unverifiable is replaced by the screen you took, same caption steps. When you can't take it, delete its cell and say in words what it claimed to show and why that is not confirmed, under "#### Not yet shown" of the item it belongs to, or the chapter's "### Limits & gaps" for a Screens image; never move the image itself there. Put it in the Abstract too when it changes what the user would conclude.
6. What the author missed (a changed screen not shown, a state not covered, a behaviour the plan asked for that no item covers) goes under "### Found by the checker" in the chapter it belongs to, as a new item starting "Added by the checker:".

Write no verdicts and no taste: no ✅⚠️❌, no scores, no "works" or "looks good". State what was shown.
Mutating requests only against disposable targets. Redact secrets as ‹redacted›.

Then render your copy (node <skill dir>/scripts/render.mjs <C>/proof.md), open <C>/proof.html at 480 px wide, and look at it.

Write <C>/check.md: the items you confirmed, the items now under Not yet shown (one line each, with why), the items you added, anything in the Claims the evidence contradicts, and the files you added or replaced in <C>/assets/. Reply with the absolute path of <C>/check.md on the first line, then the same summary.
```

## Merge

The checker never writes in `<P>`; the author merges its work:

1. Read `<C>/check.md`, then `diff -u <P>/proof.md <C>/proof.md`. Every Claim line must still be there unchanged; restore any the checker removed or softened, and say so in Limits & gaps.
2. Copy `<C>/proof.md` over `<P>/proof.md` and each file check.md lists from `<C>/assets/` into `<P>/assets/`. If you changed `<P>/proof.md` while the checker ran, apply its diff by hand instead.
3. Keep every Not yet shown it wrote, put the contradictions in the Abstract and Limits & gaps, and set `checked:` to the checker's provider and model, or `self` for a self-check; the page header then reads "checked by …" or "self-checked".
4. Render `<P>/proof.md` and only then reply to the user.
