---
name: proof
description: Prove that work does what the user wanted — claims, real evidence per claim (code with a test that fails without the change, runs, requests, screenshots, narrated video), and an honest verdict each — compiled into one private HTML document read beside the chat, with comment boxes that copy back as one feedback message.
disable-model-invocation: true
argument-hint: '[make] [<what to prove>] [--lens ui|api|code|design|data|perf] [--from <services.md>] | update | style'
metadata:
  version: "1.0.0"
  related: "throwaway-services"
---

## Runtime

At the start, detect your runtime with [runtimes.md § Detect](references/runtimes.md#detect), then read its glossary column. These terms mean exactly what that column says, everywhere in this skill and its references: **storage** (`<storage>` in paths) · **browser** · **record** · **voice** · **invoke** (`<invoke>` in commands) · **open link**.

## Route

- No action, `make`, or a description of what to prove → **Make**. `--lens` forces one lens for every claim. `--from <services.md>` takes a throwaway-services record: its app URLs are the targets, and they count as disposable.
- `update`, or a pasted message starting `Feedback on proof` → **Update**.
- `style` → print the style file, or say it is empty.

The proof for one piece of work lives in `<P>` = `<storage>/<slug>/`: `proof.md` (source), `proof.html` (rendered), `assets/` (images, video, audio, scripts). `<slug>` is the work in kebab-case (the branch topic, else the task), and stays the same across updates. The style file is `~/.agents/proof/style.md`, shared by all conversations.

## Rules

- **Private.** Never write a proof into the repo, commit it, attach it to a PR, or post it anywhere. Sharing is not part of this skill.
- **Real, not staged.** Code cells quote the tree you stamped: the commit, or the working tree when the stamp is `+dirty`; tests run on that same tree. Run and request cells hold the command you actually ran and its actual output, trimmed but not edited. Screenshots and video show the real app. A failed capture stays in the proof as what happened.
- **Honest verdicts.** ✅ proven: the evidence directly shows it · ⚠️ not verified: partial, couldn't run, or inferred only · ❌ broken: the evidence contradicts it. Never drop a claim that failed, and never raise ⚠️ without new evidence.
- **Mutating requests need a disposable target.** Anything but `GET`, `HEAD`, `OPTIONS` runs without asking only against a `--from` record or targets the user called disposable; otherwise show the request and ask first.
- **Redact** in request and run cells: `Authorization`, cookies, API keys, and fields named like token, secret, password or key become `‹redacted›`. Never capture a screen showing secrets or real personal data; use test accounts and seeded data.
- **Not inline.** The chat gets the short reply in Make step 9 and nothing else from the proof: no embedded HTML, no pasted cells. The user reads the document beside the chat and keeps talking.

## Make

1. **Style.** Read the style file if it exists. Its lines override the defaults here for presentation: voice, pace, video length, density, language.
2. **Scope.** The work is the current branch's diff against its base plus what the conversation asked for. Stamp it: commit `git rev-parse --short HEAD` (append `+dirty` when the tree has uncommitted changes), the base as `<branch> @ <short sha>`, the time.
3. **Claims**, 3 to 10. Each is one checkable sentence about what the user wanted, with its source: `user` (quote their message), `spec` (rule id or file), or `inferred` (your reading, shown as such so the user can reject it). Use the user's own words or the spec's rules when they exist. Don't stop to have claims approved; the user reacts through feedback. Add a short **Not claimed** list: what the work deliberately doesn't do.
4. **Lens per claim.** `--lens` or the user's request decides; otherwise infer it from what the claim is about:

   | Lens | Evidence |
   |---|---|
   | ui | narrated video of a flow (Make step 6) for behavior: flows, transitions, state changes; screenshots of key states for what is static |
   | api | request → response cells; for a CLI, the command and its transcript |
   | code | explain → code at `file:line` → the test that pins it → that test failing without the change and passing with it |
   | design | where the change sits against the project's rules (AGENTS.md, ADRs, the user's code-practice memory if you have it); name logic that sits in the wrong layer |
   | data | a dry run on a copy, counts before and after, a few sample rows |
   | perf | numbers before and after from the same command, as a small table |

5. **Collect evidence** as cells, in the format of [cells.md](references/cells.md).
   - **Fail without the change** (code lens): add a temporary git worktree at the merge-base, apply only the test files, run the pinning test, remove the worktree; then run it on the stamped tree. Both runs go in one run cell, the second marked `--- at HEAD <stamp> ---` with the stamp as written (`<sha>+dirty` included). The base run counts only when it fails at the asserted behavior. A pass at base, or a failure before the assertion (import, setup, compile error), means the test doesn't pin the change: mark the claim ⚠️ unless other evidence proves it. The same holds when the test can't exist at the base (it needs the new API); say why.
   - **Screenshots** with **browser**: perform the steps first, wait until the page settles, save to `<P>/assets/` as JPEG, and look at each image: wrong page, spinner or error → retry once, then keep what happened.
   - Set each claim's verdict from its evidence only, by the rule above.
6. **Video**, for ui behavior claims only: follow [video.md](references/video.md). Default length ≤ 60 s per claim unless the style file says otherwise. Look at one frame per scene (≤ ~10 per video) and check that each shows what its narration says; fix the script and re-record when one doesn't.
7. **Write** `<P>/proof.md`, then render it: `node <skill dir>/scripts/render.mjs <P>/proof.md` writes `<P>/proof.html`, overwriting the last render so the link stays valid. Fix every error it prints; treat each warning (missing image or video) as a capture to redo or a gap to state in the cell.
8. **Check the render.** Open `proof.html` with **browser** at 480 px wide, screenshot it, and look: images load, video players are present, nothing overflows sideways, the summary matches the claims.
9. **Reply**, in this shape and nothing more:

   ```markdown
   ✅ <n> proven · ⚠️ <n> not verified · ❌ <n> broken
   <top issue: the first ❌, else the first ⚠️, in one line; omit when all are ✅>
   [proof.html — <title>](<absolute path to proof.html>)
   ```

   Make the link as **open link** says. The document itself tells the user how to comment and copy feedback back, so the reply needs no hint.

## Update

Input: a pasted `Feedback on proof` message, or `update` after the work changed.

1. **Sort** each feedback item:
   - **content**: the work, a claim, or its evidence is wrong or missing → fix the work as normal work, or redo or add the evidence.
   - **presentation**: voice, pace, layout, density, language → append one dated line to the style file (`- <YYYY-MM-DD> <rule>`) and list the saved rule in `## Changes since last proof`, not in the reply.
2. **Keep the old source**: copy `<P>/proof.md` to `<P>/proof-<old commit>.md` (the source only, no HTML), so the folder doesn't grow with renders.
3. **Rebuild** the same `<slug>` at the new commit through Make steps 1–9, reusing evidence that the change didn't touch only after checking it still holds. Put a section `## Changes since last proof` first: one line per feedback item, by cell id, saying what changed and where to look, and one line per style rule saved. The reply is Make step 9's shape, unchanged.

## Style

Print `~/.agents/proof/style.md` as it is. Missing or empty → "No style rules yet; presentation feedback on a proof adds them."
