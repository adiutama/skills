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
| storage | per-conversation folder for proofs (`<storage>`), outside any repo | `$BB_THREAD_STORAGE/proof` | `~/.agents/proof/<repo>__<branch>`: repo folder name and branch, lowercased, `/` → `__` | as Claude Code | as Claude Code |
| ask | how the user picks the depth (SKILL.md Make step 1) | the question dialog (AskUserQuestion), Quick as the first, recommended option | as bb | a plain question in chat; a reply that doesn't choose means Quick | as Codex |
| checker | a fresh agent that didn't write the code, given the brief in SKILL.md Make step 6 | under Claude Code, a subagent (the Agent tool) on a different model than yours where one is available; under Codex, as Codex | a subagent (the Agent tool) | a fresh `codex exec` process with the brief as its prompt, run from the repo so it can rerun and replay: `codex exec -C <repo> -s workspace-write -c sandbox_workspace_write.network_access=true "<brief>"`; its last message is the report. If it can't run, a separate pass yourself, rereading the proof as if someone else wrote it, and the header says "checked by: self" | a separate pass yourself, as above, "checked by: self" |
| browser | open a page, perform steps, screenshot it | bb browser automation (follow the `browser-automation` skill): `bb browser-automation open --backend local --headless --machine <this host>`, steps and viewport via `bb browser-automation run <session> --script …` (`p.setViewport`, `p.emulateMediaFeatures` for dark mode, `p.shot({type:"jpeg"})`), copy each image into `<P>/assets/`, `close` the session after. | Playwright: a short script in `<P>/run/` run with `node` from the repo, loading Playwright as `scripts/video.mjs` does (`createRequire(path.join(process.cwd(), 'package.json'))('playwright')`, else from `~/.agents/proof/tools`), since a script outside the repo can't `import` it (`page.setViewportSize`, `page.screenshot({ type: 'jpeg' })`) | as Claude Code | as Claude Code |
| record | record a browser video | Playwright `recordVideo` through `scripts/video.mjs`, as in [video.md](video.md); the bb browser can't record | as bb | as bb | as bb |
| voice | text to speech, one audio file per scene | macOS: `say -o <scene>.aiff "<line>"`, then ffmpeg to WAV. Linux: `espeak-ng -w <scene>.wav "<line>"` (or `piper` if installed). Neither → captions-only video, and say so in the caption | as bb | as bb | as bb |
| open link | how the user opens `proof.md` | a Markdown link whose target is the absolute path of `proof.md` (it opens in the side panel); `bb thread open <path>` opens it in this thread's panel | the absolute path as a Markdown link | as Claude Code | the absolute path |

## Playwright

**browser** outside bb and **record** everywhere need Playwright. Use the project's own when `node -e "import('playwright')"` succeeds in the repo. Otherwise ask the user before installing; on yes, install it once into the shared tools folder, which `scripts/video.mjs` also loads from:

```sh
mkdir -p ~/.agents/proof/tools && cd ~/.agents/proof/tools && npm init -y >/dev/null && npm i playwright && npx playwright install chromium
```

## Setup

The skill loads on its own when the user asks for proof or to walk them through a change, and can still be called by name:

| Runtime | Setting |
|---|---|
| Claude Code | no `disable-model-invocation` in the `SKILL.md` frontmatter; the description carries the triggers |
| Codex | `policy.allow_implicit_invocation: true` in `agents/openai.yaml` |
