---
name: proof
description: Walk the user through finished work in one private HTML document read beside the chat — chapters by screen or area, each item with the plan, the author's claim and the evidence a fresh checker saw itself (screens first, tests, requests, code), and what is not yet shown — then take the user's feedback in the chat and answer it with more proof.
disable-model-invocation: true
argument-hint: '[make] [<what to prove>] [--level min|medium|full] [--from <services.md>] | record | analyse | update | done <chapter> | style'
metadata:
  version: "1.0.0"
  related: "throwaway-services, workflow"
---

Guide the user through the work so they can see and understand it: show it like the author proud of it, back every claim with real evidence, and say plainly what isn't done. Proud and honest: nothing is hidden; limits and gaps are stated up front as information.

The proof exists to make a good discussion: the user's feedback is answered with more proof, so wrong logic gets caught on either side, and you question an instruction that doesn't make sense instead of only doing what you're told.

## Runtime

Before the first step, detect your runtime with [runtimes.md § Detect](references/runtimes.md#detect) and read its glossary column. These terms mean exactly what that column says, here and in every reference: **storage** (`<storage>` in paths) · **checker** · **checker storage** · **browser** · **record** · **voice** · **invoke** · **open link**.

## Route

| The user says | Mode |
|---|---|
| nothing, `make`, or what to prove | **Make**. `--level` sets the top of the page; `--from <services.md>` takes a throwaway-services record: its app URLs are the targets, and they count as disposable. |
| `record`, "record my feedback", or a pasted **Copy feedback** message | **Record** |
| `analyse` | **Analyse** |
| `update` | **Update** |
| `done <n>`, "done with chapter n" | **Done** |
| `style` | print the style file, or say it has no rules yet |

One proof lives in `<P>` = `<storage>/<slug>/`: `proof.md` (source), `proof.html` (rendered), `assets/`, `feedback.md`, `analysis.md`, `progress.md` (read status). `<slug>` is the work in kebab-case (the branch topic, else the task) and stays the same across updates. The style file is `~/.agents/proof/style.md`, shared by all conversations.

## Rules

- **Private.** Never write a proof into the repo, commit it, attach it to a PR or post it anywhere.
- **Not inline.** The chat gets 2–3 lines and one Markdown link to the document, made as **open link** says. Never paste the document, its cells or an embedded HTML view into the chat.
- **No verdicts, no taste.** No ✅⚠️❌, no scores, no "works", "looks good", "clean" or "nice". Each item says what was shown. What wasn't confirmed goes under **Not yet shown**, with why. How it looks is the user's call.
- **Real, not staged.** Code quotes the tree you stamped; runs and requests hold the command actually run and its actual output, trimmed but not edited; screenshots and video show the real app. A failed capture stays in as what happened. The rules per evidence kind are in [document.md § Result](references/document.md#result).
- **Mutating requests need a disposable target.** Anything but `GET`, `HEAD`, `OPTIONS` runs without asking only against a `--from` record or targets the user called disposable; otherwise show the request and ask first.
- **Redact** `Authorization`, cookies, API keys and fields named like token, secret, password or key as `‹redacted›`. Never capture a screen with secrets or real personal data; use test accounts and seeded data.

## Make

1. **Style and stamp.** Read the style file; its lines override the defaults here for presentation (level, voice, pace, density, language). Stamp the commit (`git rev-parse --short HEAD`, plus `+dirty` when the tree has uncommitted changes), the branch, the base as `<branch> @ <short sha>`, and the environment the evidence runs in.
2. **Plan.** Gather what was agreed: the user's own words and decisions (quote them, link the message), and the spec if there is one. Never invent a plan item. An item you added yourself says "Added by me" and why.
3. **Write as the author.** Write `<P>/proof.md` in the format of [document.md](references/document.md): the abstract, then chapters by screen or area (about 5 items, a 10–15 minute read each), each item with its Plan, your Claim (what you built and why, specific, before → after when code explains it) and the evidence you already have. Screens first: show every changed screen in each state that matters, captured with **browser** and looked at before it goes in.
4. **Check.** Hand the proof to a **checker** with the brief in [checker.md](references/checker.md). It works on its own copy in the **checker storage**, never in `<P>`: it reruns, reads and looks at everything itself, writes each Result from what it saw, moves what it couldn't confirm to Not yet shown, and may add items under "Found by the checker". It never deletes your claim. Merge its copy into `<P>` as in [checker.md § Merge](references/checker.md#merge), which also sets `checked:` to who checked, or `self` when the **checker** term says to run the check pass yourself.
5. **Level.** Take it from `--level`, else the style file, else `medium`, and write it to the front matter as `level:` so Update and Done render the same. `min`: the document only. `medium` (the default): a slide deck at the top, one slide per chapter, built by the renderer from each chapter's Screens. `full`: a narrated video at the top instead, made as in [video.md](references/video.md), with `video:` in the front matter and each chapter's `at:` time. When the video can't be made (no Playwright and the user said no to installing it, no ffmpeg), leave `video:` out and say why in the Abstract: the page then shows the tour as Not yet shown above the slides.
6. **Render.** Once per machine: `npm install` in `<skill dir>/scripts/`. Then `node <skill dir>/scripts/render.mjs <P>/proof.md [--level <level>]` writes `<P>/proof.html` (one offline file; same path every time, so the link stays valid). Fix every error it prints; treat each warning as a capture to redo or a gap to state.
7. **Look.** Open `proof.html` with **browser** at 480 px wide and look: images load, nothing overflows sideways, the index matches the chapters.
8. **Reply**: the chapter count and reading time, the biggest open gap in one line, and the link.

## Record

From now on, every user message with feedback on the work or the proof goes into `<P>/feedback.md` word for word, numbered, tagged with the chapter, item or screen it is about; describe or link any screenshot they attach so the point is clear later. Write `recording: on` at the top of the file while recording. Don't analyse, fix or give opinions while recording; reply with one line per recorded point. Recording ends when the user says a bare "done" (no number) or `analyse`; set `recording: off`. `done <n>` is not an end: it runs **Done** for chapter n and recording stays on. A pasted **Copy feedback** message is recorded the same way, point by point, and turns recording on when it was off: from then on every feedback message is recorded until the bare "done" or `analyse`. It starts no analysis.

## Analyse

Follow [analyse.md](references/analyse.md): every recorded point, every Not yet shown and every `changed:` gets a class (fact, decision, taste) and an answer with evidence, conflicts with earlier agreements are raised instead of applied, and the result goes to `<P>/analysis.md`. Reply with the link and the decisions that are the user's, each with a recommended pick.

## Update

After the work changed: read the style file and apply it, as in Make step 1 (a level it or the user now sets replaces `level:`). Copy `proof.md` to `proof-<old commit>.md`, restamp, have a new **checker** for the new revision re-verify every item the change touched and merge its copy (Make step 4; a re-check of the same revision goes to the same checker, [checker.md § Re-check](references/checker.md#re-check)), and fill "Since your feedback" (each point → what changed → link to the item). Then run Make step 5 for the level now in force: when it is `full` and there is no `video:` yet, make the tour; when there is one, rewrite the scenes of every chapter whose items changed in `tour.scenes.json` and record the tour again ([video.md § Update](references/video.md#update)), so the video never shows the old commit. Render to the same path and look, as in Make steps 6–7. Keep `progress.md` for untouched chapters; clear the read mark of a chapter whose items changed. Append each presentation point the user made (voice, pace, layout, density, language, level) to the style file as one dated line, `- <YYYY-MM-DD> <rule>`. Reply as in Make step 8.

## Done

Add `- chapter <n>: read <YYYY-MM-DD>` to `<P>/progress.md`, render again, and reply with one line linking chapter n+1 (`proof.html#ch-<n+1>`), or say it was the last chapter.
