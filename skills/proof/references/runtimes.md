# Runtimes

## Detect

Read the environment with one shell call (`echo "$BB_THREAD_ID|$CLAUDECODE"`), then check top to bottom; the first match is your runtime.

| Runtime | Signal |
|---|---|
| bb | `BB_THREAD_ID` is set |
| Claude Code | `CLAUDECODE=1` |
| Codex | you are Codex (your system prompt or tool list says so) |
| none | no match |

bb runs Claude Code or Codex inside it; the bb column names both where they differ.

## Glossary

Each term means what your runtime's column says, everywhere in this skill and its references.

| Term | Meaning | bb | Claude Code | Codex | none |
|---|---|---|---|---|---|
| storage | per-conversation folder for proofs, outside any repo | `$BB_THREAD_STORAGE/proof` | `~/.agents/proof/<repo>__<branch>`: repo folder name and branch, lowercased, `/` → `__` | as Claude Code | as Claude Code |
| checker | a fresh agent that verifies the proof (brief: [checker.md](checker.md)); it did not write the code | a child worker thread, read-only on the repo, on a different model than yours where one is available (`bb provider models` lists them). Write the brief to `<P>/checker-brief-<rev>.md`; `<rev>` is what `sh <skill dir>/scripts/rev.sh` prints in the repo: the short sha, or `<sha>-dirty-<hash of the change>` for a dirty tree, so a dirty tree that changes again is a new revision. Find the workflow skill with `sh <skill dir>/scripts/find-workflow.sh` (beside this skill, in the repo's or any runtime's skill folders); its spawn guard refuses a raw `bb thread spawn`, so when it prints a path, spawn only through it: `sh <printed path> spawn --role proof-checker --effort medium --brief <P>/checker-brief-<rev>.md --slice <slug>-<rev> --provider <provider> --model <model id>`. The slice is per revision: a second checker for the same revision is refused while the first has no report (it never writes one), so to re-check that revision tell the first one (`sh <printed path> tell <id> -` with the request on stdin, as in [checker.md § Re-check](checker.md#re-check)); a new revision gets its own. When it prints nothing (exit 1): `bb thread spawn --parent-self --environment "$BB_ENVIRONMENT_ID" --provider <provider> --model <model id> --reasoning-level medium --permission-mode auto --title "proof checker · <slug>-<rev>" --prompt-file <P>/checker-brief-<rev>.md`. If that can't run (a leftover spawn guard refuses it, or the launch fails) and you are Claude Code, a subagent (the Agent tool) with the brief as its prompt. Run the check pass yourself (`checked: self`) only when none of these can run. A child thread's turn end wakes you with its reply; a subagent returns it | a subagent (the Agent tool) with the brief as its prompt | none: run the check pass yourself and set `checked: self` | as Codex |
| checker storage | where the checker writes, `<C>` in [checker.md](checker.md): its own folder, never `<P>` | a child thread: `$BB_THREAD_STORAGE/proof-check/<slug>-<rev>` as the checker's own shell expands it (its own thread's storage; write that literal into the brief). A subagent or a self-check: `<storage>/_checks/<slug>-<rev>` | `<storage>/_checks/<slug>-<rev>` | as Claude Code | as Claude Code |
| browser | open a page, perform steps, screenshot it | bb browser automation (follow the `browser-automation` skill): `bb browser-automation open --backend local --headless --machine <this host>`, steps and viewport via `bb browser-automation run <session> --script …` (`p.setViewport`, `p.emulateMediaFeatures` for dark mode, `p.shot({type:"jpeg"})`), copy each image into `<P>/assets/`, `close` the session after. A local file opens as a `file://` URL | Playwright: a short script in `<P>/assets/` run with `node` (`page.setViewportSize`, `page.screenshot({ type: 'jpeg' })`) | as Claude Code | as Claude Code |
| record | record a browser video | Playwright `recordVideo` in a node script in `<P>/assets/`, as in [video.md](video.md); the bb browser can't record | as bb | as bb | as bb |
| voice | text to speech, one audio file per scene | macOS: `say -o <scene>.aiff "<line>"`, then ffmpeg to WAV. Linux: `espeak-ng -w <scene>.wav "<line>"` (or `piper` if installed). Neither → captions-only video, and say so in the caption | as bb | as bb | as bb |
| invoke | the command that calls this skill | `/proof` under Claude Code · `$proof` under Codex | `/proof` | `$proof` (or pick it from `/skills`) | the skill's name |
| open link | how the user opens `proof.html` | a Markdown link whose target is the absolute path of `proof.html` (append `#ch-<n>` for a chapter); `bb thread open <path>` opens it in this thread's panel. If the user says it didn't open, give them `open <path>` too | the absolute path as a Markdown link, plus `open <path>` (macOS) or `xdg-open <path>` (Linux) to run if it doesn't open | as Claude Code | the absolute path and the `open` / `xdg-open` command |

## Playwright

**browser** outside bb and **record** everywhere need Playwright. Use the project's own when `node -e "import('playwright')"` succeeds in the repo. Otherwise ask the user before installing; on yes, install it once into the shared tools folder, which the video recipe also loads from:

```sh
mkdir -p ~/.agents/proof/tools && cd ~/.agents/proof/tools && npm init -y >/dev/null && npm i playwright && npx playwright install chromium
```

## Setup

The skill loads on its own when the user asks for proof or a walkthrough, and `invoke` still calls it by name:

| Runtime | Setting |
|---|---|
| Claude Code | no `disable-model-invocation` in the `SKILL.md` frontmatter; the description carries the triggers |
| Codex | `policy.allow_implicit_invocation: true` in `agents/openai.yaml` |
