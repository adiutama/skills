---
name: proof
description: Prove finished work to the user in one private Markdown document read beside the chat, in a fixed shape, Problem → Context → Solution on top (the user's asks, annotated before/after screens, what is not yet shown), then evidence chapters that back it up with real screenshots, video, code snippets, commands and their output. It then records the user's feedback and answers it with more proof. Use when the user asks to prove the work or a change ("prove it", "prove your work", "show me proof"), to walk them through or demo a change ("walk me through this change", "make a walkthrough"), or to record or analyse their feedback on it ("record my feedback", "analyse my feedback"). Not for proving a theorem, a math statement or a claim in general.
argument-hint: '[make] [<what to prove>] [--level min|medium|full] | record | analyse | update'
metadata:
  version: "1.0.0"
  related: ""
---

Guide the user through the work so they can see and understand it: show it like an author proud of it, back every claim with real evidence, and say plainly what isn't done. Nothing is hidden; limits and gaps are stated up front as information.

The proof exists to make a good discussion: the user's feedback is answered with more proof, so wrong logic gets caught on either side, and you question an instruction that doesn't make sense instead of only doing what you're told.

## Runtime

Before the first step, detect your runtime with [runtimes.md § Detect](references/runtimes.md#detect) and read its glossary column. These terms mean what that column says: **storage** · **browser** · **record** · **voice** · **checker** · **open link**.

## Route

| The user says | Mode |
|---|---|
| nothing, `make`, what to prove, "prove it", "walk me through this change" | **Make** |
| `record`, "record my feedback" | **Record** |
| `analyse`, "analyse my feedback" | **Analyse** |
| `update`, or the work changed after a proof | **Update** |

One proof lives in `<P>` = `<storage>/<slug>/`: `proof.md`, `assets/` (screenshots, video), `run/` (every script and seed you wrote for it, so its links stay inside `<P>`), `feedback.md`, `analysis.md`. `<slug>` is the work in kebab-case (the branch topic, else the task) and stays the same across updates. Presentation preferences the user states (level, voice, density, language) go to `~/.agents/proof/style.md`, one dated line each, and apply to every later proof. How to run each repo for a proof lives in `~/.agents/proof/repos/<repo>/run.md` (`<repo>` is the repo folder name), shared by every proof of that repo.

## Rules

- **Private.** Never write a proof into the repo, commit it, attach it to a PR or post it anywhere.
- **Not inline.** The chat gets the short reply each mode names, with one link made as **open link** says. Never paste the document into the chat.
- **No verdicts, no taste.** No ✅⚠️❌, no scores, no "works", "looks good", "clean". Say what was shown. What wasn't confirmed goes under **Not yet shown**, with why. How it looks is the user's call.
- **Real, not staged.** Code is quoted from the stamped tree; commands show what was actually run and its actual output, trimmed but not edited; screenshots and video show the real app. A failed capture stays in as what happened.
- **Never the user's own data or servers.** Anything that changes state (a mutating request, a click that saves) runs only against a throwaway run you started, or a target the user called disposable; otherwise ask first.
- **Redact** `Authorization`, cookies, keys and fields named like token, secret or password as `‹redacted›`. Never capture a screen with secrets or real personal data.

## Make

1. **Stamp and level.** Read the style file. Stamp the commit (`git rev-parse --short HEAD`, `+dirty` when the tree has changes), the branch and the base. Level from `--level`, else the style file, else `medium`: `min` the top and the evidence chapters; `medium` also one record step by step; `full` also a narrated video in the Solution, under its comparison.
2. **Asks.** Gather what the user asked and what was decided: their own words (quote them) and the spec if there is one. Number the asks `A1`, `A2`…; these are what the proof must answer. Never invent one; one you added yourself says "Added by me" and why.
3. **Throwaway run.** When the change shows on a screen or in data, a live run is required: run the app with its own fresh data and a free port. Read `~/.agents/proof/repos/<repo>/run.md` first when it exists and follow it: where the app runs, the env that isolates it, migrate and seed, start and stop, sign-in, and the gotchas earlier proofs hit. Reach the starting state the cheap way, in this order: the app's seed, its test factories, then raw SQL on the throwaway database; use the UI only for the steps being proven and for screenshots. When reaching a state or a step fails three times, stop trying: it goes to Not yet shown with the concrete reason. If an installed skill sets up disposable environments and you may run it, use it. Otherwise start it yourself: a temp data dir, migrate, a small synthetic seed, the app on `127.0.0.1` and a port nothing else uses, never the user's `.env`, database or ports. First find where the app reads its database, port and outside services (env vars, the `.env*` files its loader reads, config defaults), and make your values win over all of them; then check the running app shows a record only your seed has. If yours can't win, don't start. The reset rebuilds all the throwaway data, not just the seeded tables: drop and recreate the temp database or data dir, migrate, seed (or start a fresh run), so rows the steps wrote elsewhere (audit events, jobs, sessions) are gone too. Give everything you create a unique run id in its name (temp dir, database, worktree), and record each as you create it, with each server's pid and process group. Tear down only what that record lists, never by port or name pattern, so a collision on start can't make you stop the user's server or drop a database you didn't create. Stop it and delete its data when the proof is done, also when you stop early. Before stopping, write or update `run.md` with what worked and what cost you time: exact commands, ports, seed logins, how the starting state was reached, gotchas. Short and current; never real secrets. Skip it only for a concrete reason (it can't be isolated, it can't start, no seed reaches the state); that reason is the first line of **Not yet shown** in the Solution. "Didn't run one" is not a reason.
4. **Capture.** Reset to the seed before each pass that changes state: this capture, the check, the video. Screens first: every changed screen in each state that matters, with **browser**. Before each shot, mark what to notice with [scripts/annotate.js](scripts/annotate.js) (numbered boxes, evaluated in the page), and take before and after at the same viewport with the same numbers so they compare. "Before" comes from a second throwaway run of the base: a temporary `git worktree add --detach <tmp> <base>`, the same seed and isolation rules, removed with `git worktree remove --force <tmp>` afterwards. Never check out the base in the user's checkout. When the user's own screenshot already shows the problem and `run.md` says the base is slow or blocked, or a base run actually failed, use theirs as "before" instead of a second run: redacted, labelled as the user's screenshot and by state, never by commit, with a caption key in place of in-page marks. If the base can't run, say so as a gap and label the comparison by state or action ("before the click"), never by commit. Look at each image before it goes in: the marks sit on the right elements and nothing is covered. Run the commands and requests the claims rest on. At `full`, make the video ([video.md](references/video.md)).
5. **Write** `<P>/proof.md` in the shape of [document.md](references/document.md), as the author: the evidence chapters first, then Problem → Context → Solution on top, last, from what the evidence shows.
6. **Check.** Hand `proof.md` to a **checker**, a fresh agent that didn't write the code, with this brief: "First read only Problem, Context and Solution in `<P>/proof.md`, and write in two or three sentences of your own what the problem was and what changed. Then read the rest. The app runs at `<URL>`; `<reset command>` restores the seed, run it before you replay. Don't trust the author: open every screenshot, replay the steps, and rerun the commands the asks table's evidence rests on; don't rerun whole test suites the proof only reports counts from. Report where your own summary of the top differs from what the evidence shows, each claim the evidence doesn't show, each verdict word in the author's own prose (works, as intended, looks good, clean; not in command output or quoted words), each command whose output differs, and each image that doesn't show what its caption says. Edit nothing." When its summary of the top misses the point, rewrite the top once. When the checker is an agent, give only the new top to another fresh agent (no evidence, no replay) for the same two-or-three-sentence summary; when it was a self-check, reread only the new top yourself and keep "checked by: self". If it still doesn't match, say so in the reply as a gap; no further rounds. Fix the rest of what it reports, or move it to Not yet shown. Put who checked in the header line.
7. **Stop** the throwaway run (step 3).
8. **Reply** in this shape, nothing more:

   ```markdown
   **Proof ready:** [proof.md](<open link>) · <chapters> evidence chapters · ~<minutes> min
   **Problem → solution:** <one line, the user's words>
   **Shown:** <shown> of <asks> asks (A1, A2); **not yet shown:** <what, why>
   **Decision for you:** <question>. My pick: <pick>, because <why>.
   ```

   Leave out a line that has nothing to say.

## Record

From now on, every user message with feedback on the work or the proof goes into `<P>/feedback.md` word for word, numbered, tagged with the ask, chapter, item or step it is about; describe any screenshot they attach. Don't analyse, fix or argue while recording; reply with one line per recorded point. Recording ends on a bare "done" or `analyse`.

## Analyse

Follow [analyse.md](references/analyse.md): every recorded point and every Not yet shown gets a class (fact, decision, taste) and an answer with evidence; conflicts with earlier agreements are raised, not applied. Reply with the link to `<P>/analysis.md` and the decisions that are the user's, each with a recommended pick.

## Update

After the work changed: copy the whole `<P>` folder to `<storage>/<slug>@<old commit>/` so the old proof keeps its own screenshots and video, then follow Make's order on what the change touched: restamp; redo the captures and items (a fresh throwaway run if needed) and, at `full`, the video ([video.md § Update](references/video.md#update)); rewrite Problem → Context → Solution from the new evidence (a gap now shown leaves Not yet shown) and fill **Since your feedback**: each point → what changed → link to the item; then check (Make step 6), so the checker reads the new top; stop the run and reply as in Make steps 7–8.
