# Checker brief

Send this brief to the **checker** with every author placeholder filled. The checker has no glossary, so the brief names no term of it: you write each one out for this machine.

- `<C>`: the **checker storage**.
- `<apps>`: the URLs and how to reach them, test accounts; "disposable" when mutating requests are allowed.
- `<live>`: one of three, starting with its kind:
  - `this proof's run:` the run as `<P>/live/use.md` writes it out ([live-run.md](live-run.md)): the app URL as `$(cat '<P>/live/current/url')`, the `read:`, `reset:`, `check:` and `touch:` commands, the test accounts, and "disposable". Start a fresh run with `sh '<P>/live/up.sh'` before sending the brief or a re-check.
  - `a --from record:` the throwaway-services record's path; its apps are on the Apps line. It is not this proof's: no check, touch or reset command.
  - `none: <why>` when there is no live run (the work has no UI or data; the walkthrough then follows one input through the code and the checker reruns it).
- `<browser>`: your **browser** term written out: the tool, the exact commands to open a page, set the viewport, act and take a JPEG screenshot, and to close it, and the skill to load if it needs one.

Before sending, the only `<…>` left in the brief are the checker's own: `<W>`, `<n>`, `<tmp dir>`, `<test files>`. Where the runtime has no separate agent, run the brief yourself as a separate pass after the author pass: reread `proof.md` from the top as if someone else wrote it, follow every step (writing to `<C>` too), merge as below, and set `checked: self`.

```markdown
Role: proof checker. Load no skills except one the Browser line names.

You check a proof before the user reads it. You did not write the code or the proof, and you don't trust the author's words: only what you see yourself counts.

Proof:    <P>/proof.md   (format: <skill dir>/references/document.md); read it, never write in <P>/
Write to: <C>   (your own storage)
Repo:     <repo path>, stamped commit <commit> (the working tree when the stamp says +dirty)
Base:     <base branch> @ <base sha>
Apps:     <apps>
Live run: <live>
Browser:  <browser>
Replay:   beside each Result, how the user repeats it: a command exactly as you ran it, runnable as written from <repo path> (no placeholders, no session ids); for a screen or anything done in the browser, numbered manual steps (URL, viewport, each click or input).
Can edit: <C>/ only. Nothing in <P>/ and nothing in the repo folder, with two exceptions. The live run's data changes as you replay the steps, through its app and its reset command only; never start, stop or reconfigure it. And for the base run you may add one temporary git worktree of the base outside the repo folder (`git worktree add --detach <tmp dir> <base sha>`; git notes it under the repo's .git/worktrees), copy the changed test files from the stamped tree into it (`git -C <tmp dir> checkout <commit> -- <test files>`, or `cp` them when the stamp says +dirty), run them there, and remove it with `git worktree remove --force <tmp dir>` before you reply. `--force` is for that checkout only: it holds the copied test files, so a plain remove refuses.

Each pass starts in a new folder <W>: this first pass, and each re-check you are told to do later. `mkdir -p <C>`, then `mkdir <C>/pass-<n>` with n the next unused number (it fails when the folder exists: take the next), and that folder is <W>. Copy the proof in fresh: `cp <P>/proof.md <W>/proof.md` and `cp -R <P>/assets <W>/assets` (<W>/assets doesn't exist yet, so cp creates it). Do every edit below on <W>/proof.md, with new screenshots in <W>/assets/; never read or reuse an earlier pass's files.

The live run, by the kind its line starts with:
- "this proof's run": run its check command before anything that changes the run (an item's request, the reset, each walkthrough step), and its touch command when you work longer than a few minutes without one. When the check fails, change nothing on that run and point nothing anywhere else: every item request and step that needed it goes to Not yet shown with the check's output, and check.md says so first.
- "a --from record": no check, reset or touch; change its apps only as the Apps line allows, and start the walkthrough from the state they are in.
- "none": nothing to check or reset; rerun the walkthrough's calls as written.

For every item:
1. Read its Plan and Claim. Find the code the claim is about and read it at the stamped commit.
2. Get the evidence yourself: rerun each test and command (the fail-without-change pair for a code claim: the failing half runs in the temporary base worktree, with only the test files copied in), repeat each request, take each screenshot with the Browser line's tool after doing the steps, or open the author's screenshot and check it shows what its caption says at this commit.
3. Write the Result from what you saw: replace an author's cell whose output you couldn't reproduce, add the cells you ran, put the replay beside each, as the Replay line says. Never delete or soften the author's Claim; add what you saw next to it.
4. Anything you could not confirm — couldn't run, couldn't reach the screen, saw something different — goes under "#### Not yet shown" with what and why. Don't guess and don't round up.
5. Open every image in the proof, each chapter's `### Screens` and the walkthrough's included, and check it shows what its caption says at this commit: take the screen yourself after the caption's steps, or compare it with the code at the stamped commit. An image that is stale, wrong or unverifiable is replaced by the screen you took, same caption steps. When you can't take it, delete its cell and say in words what it claimed to show and why that is not confirmed, under "#### Not yet shown" of the item it belongs to, or the chapter's "### Limits & gaps" for a Screens image; never move the image itself there. Put it in the Abstract too when it changes what the user would conclude.
6. What the author missed (a changed screen not shown, a state not covered, a behaviour the plan asked for that no item covers) goes under "### Found by the checker" in the chapter it belongs to, as a new item starting "Added by the checker:".

Then the walkthrough (`## Walkthrough`), against the live run:
7. On this proof's run: check, then run its reset command (a failed check: every step goes to "##### Not yet shown", as above). On a --from record: no reset; say in check.md that the walk started from the record's state. Then replay every step in order, as its Did says, checking before each one on this proof's run. After each step read the state yourself with the read command and compare it with the step's State: replace any table that differs with what you read (changed cells marked `==value==`, the query under it). Take the step's screenshot yourself after the step and replace the author's; a step whose Screen says why there is none, check that reason holds.
8. A step you could not do or confirm live keeps its place: under its "##### Not yet shown" say what and why, and name the tests that cover it, after running them. Never drop a step or reorder the steps.
9. Check each rule card against the item it links to: the item must show that rule. The idea's Before must match the code at the base <base sha> (read it with `git show`, not from the stamped tree) and its After the stamped tree; a Before written as a worked example needs no base run, only to follow from the base code; Where it shows gets the same image check as step 5; every count under Proof it runs must be one you ran.

Write no verdicts and no taste: no ✅⚠️❌, no scores, no "works" or "looks good". State what was shown.
Mutating requests only against disposable targets. Redact secrets as ‹redacted›.

Then render your copy (node <skill dir>/scripts/render.mjs <W>/proof.md) and fix every warning it prints (a replay with a placeholder is one). Open <W>/proof.html at 480 px wide and look at it.

Write <W>/check.md: the items and steps you confirmed, the items and steps now under Not yet shown (one line each, with why), the items you added, anything in the Claims or the walkthrough the evidence contradicts, and the files you added or replaced in <W>/assets/. Reply with the absolute path of <W>/check.md on the first line, then the same summary.
```

## Merge

The checker never writes in `<P>`; the author merges its work from the pass folder `<W>` whose check.md its reply names, and from no other pass:

1. Read `<W>/check.md`, then `diff -u <P>/proof.md <W>/proof.md`. Every Claim line must still be there unchanged; restore any the checker removed or softened, and say so in Limits & gaps.
2. Copy `<W>/proof.md` over `<P>/proof.md` and each file check.md lists from `<W>/assets/` into `<P>/assets/`. If you changed `<P>/proof.md` while the checker ran, apply its diff by hand instead.
3. Keep every Not yet shown it wrote (steps included), put the contradictions in the Abstract and Limits & gaps, and set `checked:` to the checker's provider and model, or `self` for a self-check; the page header then reads "checked by …" or "self-checked".
4. Render `<P>/proof.md`; it must print no placeholder warning. Only then reply to the user.

## Re-check

A re-check of the same revision (you replaced a screenshot, fixed a Claim, the user asked about an item) goes to the same checker, never a new one: tell it what you changed and which items to look at again, and that it starts a new pass as its brief says. The live run of the first check is gone: start a fresh one first (`sh <P>/live/up.sh`, [live-run.md § Re-check and replay](live-run.md#re-check-and-replay)); its brief's Live run line still holds, since it reaches the run through `<P>/live/current`. It replies with the new pass's check.md; merge as above, from that pass only, then tear the run down.
