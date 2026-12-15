---
name: proof
description: Prove finished work to the user in one private Markdown document read beside the chat, in a fixed shape, Problem → Context → Solution on top (the user's asks, annotated before/after screens, what is not yet shown), then evidence chapters that back it up with real screenshots, video, code snippets, commands and their output. It then records the user's feedback and answers it with more proof. Use when the user asks to prove the work or a change ("prove it", "prove your work", "show me proof"), to walk them through or demo a change ("walk me through this change", "make a walkthrough"), or to record or analyse their feedback on it ("record my feedback", "analyse my feedback"). Not for proving a theorem, a math statement or a claim in general.
argument-hint: '[make] [<what to prove>] [quick | full | full with video] | record | analyse | update'
metadata:
  version: "1.0.0"
  related: ""
---

Guide the user through the work so they can see and understand it: show it like an author proud of it, back every claim with real evidence, and say plainly what isn't done. Nothing is hidden; limits and gaps are stated up front as information.

The proof exists to make a good discussion: the user's feedback is answered with more proof, so wrong logic gets caught on either side, and you question an instruction that doesn't make sense instead of only doing what you're told.

## Runtime

Before the first step, detect your runtime with [runtimes.md § Detect](references/runtimes.md#detect) and read its glossary column. These terms mean what that column says: **storage** · **ask** · **browser** · **record** · **voice** · **checker** · **open link**.

## Route

| The user says | Mode |
|---|---|
| nothing, `make`, what to prove, "prove it", "walk me through this change" | **Make** |
| "full" or "full with video", right after a Quick proof (a bare "yes" answers its Decision for you) | **Make**, full on top of it (step 8) |
| `record`, "record my feedback" | **Record** |
| `analyse`, "analyse my feedback" | **Analyse** |
| `update`, or the work changed after a proof | **Update** |

One proof lives in `<P>` = `<storage>/<slug>/`: `proof.md`, `assets/` (screenshots, video), `run/` (every script and seed you wrote, so links stay inside `<P>`), `feedback.md`, `analysis.md`. `<slug>` is the work in kebab-case (the branch topic, else the task), the same across updates. Presentation preferences the user states (depth, voice, density, language) go to `~/.agents/proof/style.md`, one dated line each, for every later proof. How to run a repo lives in `~/.agents/proof/repos/<repo>/run.md` (`<repo>` is its folder name), shared by its proofs.

## Rules

- **Private.** Never write a proof into the repo, commit it, attach it to a PR or post it anywhere.
- **Not inline.** The chat gets the short reply each mode names, with one link made as **open link** says, never the document.
- **No verdicts, no taste.** No ✅⚠️❌, no scores, no "works", "looks good", "clean". Say what was shown. What wasn't confirmed goes under **Not yet shown**, with why. How it looks is the user's call.
- **Real, not staged.** Code is quoted from the stamped tree; commands show what was actually run and its actual output, trimmed but not edited; screenshots and video show the real app. A failed capture stays in as what happened.
- **Never the user's own data or servers.** Anything that changes state (a mutating request, a click that saves) runs only against a throwaway run you started, or a target the user called disposable; otherwise ask first.
- **Redact** `Authorization`, cookies, keys and fields named like token, secret or password as `‹redacted›`. Never capture a screen with secrets or real personal data.

## Make

1. **Stamp and depth.** Read the style file. Stamp the commit (`git rev-parse --short HEAD`, `+dirty` for a changed tree), the branch and the base. Take the depth from the request or the style file ("quick proof", "full proof", "with video", "always full"); otherwise **ask** once, before any other work, with the three choices and their times, Quick as the default:

   | Depth | Time | Holds |
   |---|---|---|
   | **Quick** | ~10–15 min | a run of the branch; the top; changed screens, after only; the commands the asks rest on; Tests |
   | **Full** | ~30 min | also before/after from a base run, One record step by step, Fails without the change for a bug fix, a checker that replays the UI |
   | **Full with video** | ~40 min | also a narrated video in the Solution ([video.md](references/video.md)) |

2. **Asks.** Gather what the user asked and what was decided, in their quoted words, and the spec if any. Number the asks `A1`, `A2`…; the proof must answer each. Never invent one; one you added says "Added by me" and why.
3. **Throwaway run.** A change that shows on a screen or in data needs one. Skip it only for a concrete reason (it can't be isolated, it can't start, no seed reaches the state), the first line of **Not yet shown**; "didn't run one" is not a reason.
   - **Start.** Follow `run.md` when it exists. If an installed skill sets up disposable environments and you may run it, use it. Otherwise: a temp data dir, migrate, a small synthetic seed, the app on `127.0.0.1` and a port nothing else uses, never the user's `.env`, database or ports. First find where the app reads its database, port and outside services (env vars, the `.env*` files its loader reads, config defaults) and make your values win over all of them, then check the app shows a record only your seed has. If yours can't win, don't start.
   - **Record what you create.** Give everything a unique run id in its name (temp dir, database, worktree, snapshot) and record it as you create it, with each server's pid and process group. Tear down only what the record lists, never by port or name pattern, so a collision can't stop the user's server or drop a database you didn't create.
   - **State and snapshot.** Reach the starting state the cheap way: the app's seed, its test factories, then raw SQL on the throwaway database; the UI only for the steps being proven and for screenshots. A state or step that fails three times: stop trying; it goes to Not yet shown with the concrete reason. Then **snapshot** all the throwaway data (a dump of each database, a copy of each data dir). A reset drops and recreates the temp database or data dir and restores the snapshot, so rows written elsewhere (audit events, jobs, sessions) go too; never reseed and re-walk the UI. The snapshot lives and dies with this run.
4. **Capture.** Restore the snapshot before each pass that changes state. Screens first: every changed screen in each state that matters, with **browser**, marked with [scripts/annotate.js](scripts/annotate.js); check each image before it goes in: marks on the right elements, nothing covered. Then the commands and requests the claims rest on. At Full, "before" comes from a second throwaway run of the base in a temporary `git worktree add --detach <tmp> <base>` (same seed, snapshot and isolation rules; `git worktree remove --force <tmp>` after), never in the user's checkout. The user's own screenshot of the problem is the before at Quick, and at Full when `run.md` says the base is slow or blocked or its run failed. At Full with no before, say so as a gap and label the comparison by state or action ("before the click"), never by commit. With video, make it last.
5. **Write** `<P>/proof.md` in the shape of [document.md](references/document.md), as the author, evidence chapters first and the top last.
6. **Check.** Hand `proof.md` to a **checker** with this brief: "Read only Problem, Context and Solution in `<P>/proof.md` and write in two or three sentences what the problem was and what changed. Then read the rest, trusting nothing: compare every image with its caption and rerun the commands the asks table rests on, not whole test suites the proof only counts. Report where your summary differs from the evidence, claims the evidence doesn't show, verdict words in the author's prose (works, as intended, looks good, clean; not in output or quotes), commands whose output differs, and images that don't show their caption. Edit nothing." With a live run, add: "`<reset command>` restores the snapshot: run it once before each independent sequence of state-changing commands or requests, then rerun that sequence in order"; at Full, also: "The app runs at `<URL>`: restore, then replay the steps." When its summary misses the point, rewrite the top once; at Full with an agent checker, a second fresh agent summarises the new top alone, otherwise you reread it against the report. Still off: a gap in the reply, no further rounds. Fix the rest of the report, or move it to Not yet shown. The header line says who checked.
7. **Stop.** Update `run.md`: where the app runs, the env that isolates it, exact commands (migrate, seed, start, stop, snapshot, restore), ports, seed logins, how the state was reached, what cost you time; short, current, no real secrets. Then tear the run down by its record (step 3), snapshot included, also when you stop early.
8. **Reply** in this shape, nothing more:

   ```markdown
   **Proof ready:** [proof.md](<open link>) · <chapters> evidence chapters · ~<minutes> min
   **Problem → solution:** <one line, the user's words>
   **Shown:** <shown> of <asks> asks (A1, A2); **not yet shown:** <what, why>
   **Decision for you:** <question>. My pick: <pick>, because <why>.
   **Full proof:** say "full" for <what it adds>, ~<minutes> min more ("full with video", ~<minutes> min).
   ```

   Leave out a line with nothing to say; the last only after a Quick proof. On "full", add only what Quick lacks to the same `<P>`, keeping every id. If the Quick proof had a live run, start a fresh one (step 3), reach the state, snapshot it, rerun the Quick proof's commands and requests on it, replacing their text and output under the same ids; then steps 4–8 for what's missing; if not, add only what needs no run, then steps 5–8. Header: `depth: full`.

## Record

From now on, every user message with feedback on the work or the proof goes into `<P>/feedback.md` word for word, numbered, tagged with the ask, chapter, item or step it is about; describe any screenshot they attach. Don't analyse, fix or argue while recording; reply with one line per recorded point. Recording ends on a bare "done" or `analyse`.

## Analyse

Follow [analyse.md](references/analyse.md): every recorded point and every Not yet shown gets a class (fact, decision, taste) and an answer with evidence; conflicts with earlier agreements are raised, not applied. Reply with the link to `<P>/analysis.md` and the decisions that are the user's, each with a recommended pick.

## Update

After the work changed: copy `<P>` to `<storage>/<slug>@<old commit>/` so the old proof keeps its screenshots and video. Then follow Make on what the change touched: restamp; keep the depth the proof was made at unless the user asks for another (that depth is this update's depth); redo the captures and items (a fresh run if needed), and, when this update's depth is full with video, the video ([video.md § Update](references/video.md#update)); rewrite the top from the new evidence (a gap now shown leaves Not yet shown) and fill **Since your feedback**: each point → what changed → link to the item; check (step 6), then stop and reply (steps 7–8).
