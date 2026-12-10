# Live run

A throwaway copy of the app that the walkthrough's record goes through: its own ports, its own data, synthetic seed only, torn down when the proof is checked. Make runs one when the change touches a UI or data; a re-check, a replay and an Update each start a fresh one. With `--from <services.md>` the record's services are the target instead, and nothing here starts or stops them.

This file is a safety contract plus one tested recipe (SQLite). For any other engine, apply the contract to the project's own setup (its compose file, CI services, test setup); there is no per-engine recipe to copy. `scripts/live.mjs` does the parts that must not be done by hand: run ids, ports, starting and recording processes, the readiness check, the guard and teardown. `LIVE` below is `node '<skill dir>/scripts/live.mjs'`; quote every path you write out, since storage paths can hold spaces.

## Files

| Path | What it is |
|---|---|
| `<P>/live/up.sh` | Starts a fresh run of this proof at its revision and prints the app URL. Written once per revision; a re-check, a replay or the user runs it as is. |
| `<P>/live/use.md` | How to use whichever run is up: `start: sh <P>/live/up.sh`, `app: $(cat <P>/live/current/url)`, the `read:` and `reset:` commands, test accounts, `stop: LIVE down <P>` (written out). The checker brief's Live run line comes from it. |
| `<P>/live/seed.sql` | The seed, with `@RUN_ID@` in the marker record (rule 9). |
| `<P>/live/current` | Link to the run that is up; gone when none is. Replays reach the run through it, so they work on every fresh run. |
| `<L>` = `<P>/live/<run id>/` | One run: `run.json` and `live.md` (the record), `seed.sql` (the seed with this run's id), `data/`, logs, `url`. Teardown keeps only the record and the seed. |

## Contract

Every rule holds for every engine and every process the run starts.

1. **Never the user's own.** Never connect to, reuse, stop or change a database, server, container, volume or port the run didn't start: not the dev database, not a port in use, not another proof's run. A port in use is someone else's.
2. **New and unique every time.** `LIVE new <P>` makes the run id (`<yyyymmdd-hhmmss>-<6 random hex>`) and `<L>`. Every name the run creates carries the run id (a database, a schema). A new data directory under `<L>/data/` and a new database each time; never copy data out of a real database, the dev one included.
3. **Loopback only, side listeners included.** Every listener binds `127.0.0.1` on a port from `LIVE port <L>`. Turn off or bind any second listener the server opens by default (MySQL's X Plugin on 33060, admin and metrics ports, debuggers). `LIVE ready` fails when the process group listens anywhere else.
4. **Short socket dir.** A server that makes a Unix socket puts it in `$SOCK` (`/tmp/proof-XXXXXX` from `LIVE new`, checked to fit the 103-byte macOS socket-path limit, removed at teardown), never under `<P>` or `<L>`, whose paths are too long. Or turn the socket off and use TCP only.
5. **Record first, then start, in its own process group.** Start every process with `LIVE start <L> <name> [--port <port>] --cwd <dir> -- <command>`: it records the command, starts it in a new process group with `PROOF_LIVE_RUN=<L>` and `PROOF_RUN_ID=<run id>` set, logs to `<L>/<name>.log`, and records its pid, process group, start time and command line. Never `&`, `nohup` or a daemon flag outside it: a process that leaves its group can't be identified at teardown.
6. **No containers.** A service that needs a container or a named volume (no local binary for it) is not supported: its listener belongs to the container daemon, not to a process of the run, and what the daemon keeps can't be stopped by identity. Start no container; the steps that need that service go to Not yet shown with why. To show them live, the user can hand over a throwaway-services record with `--from`.
7. **The effective target before any write.** Before migrate, seed or start, work out where the app will really write: its env vars, every `.env*` file its loader reads and whether those override the environment, per-environment config files, defaults, anything that migrates or seeds on boot, and workers. Set the run's target in the way that wins (often the env var; else a config file under `<L>` the app is pointed at); never edit the user's `.env` or config. If the run's target can't be made to win, don't start: the steps that needed it go to Not yet shown with why. Migrate and seed write to the explicit path or URL under `<L>`, `$SOCK` or a run port, and `up.sh` checks it is one before writing.
8. **Ready means trusted.** `LIVE ready <L> app --path <page> --marker "$RUN_ID"` waits until the listener on the run's port is the recorded process or its group while the recorded leader still runs, the group listens only on loopback run ports, and the page shows the seeded record that carries the run id. The marker is the proof that the app reads this run's data. Run `LIVE check <P>` before anything that changes the run (a step, an item's request, the reset) and before every replay; it also renews the run's time. When it fails, stop using the run, never point a step anywhere else, and start a fresh one with `up.sh`.
9. **Synthetic seed only.** Made-up names, test accounts, no real personal data. The seed holds one marker record carrying `@RUN_ID@`, in a row or table of its own that the walkthrough never edits, hides or deletes, on a page `LIVE check` can read (a list page, a health or status page); never the walkthrough's record, since `check` runs before every step. It may show in screens and tells the reader which run they see. Make the seed a reset: it empties the tables it fills, then inserts, in one transaction.
10. **Mutating requests only against it.** The run is disposable: steps may create, edit and delete freely there, and nowhere else.
11. **Teardown always runs.** Four layers, so no exit path leaves the run up:
    - `up.sh` traps `EXIT INT TERM HUP` until the app is ready: a failing step or Ctrl-C while starting tears the run down.
    - The guard (started by `LIVE new`, recorded in `live.md`) tears the run down on `SIGINT`, `SIGTERM`, `SIGHUP`, when the run's time runs out, or when a teardown was abandoned (its owner died while `stopping`). The time is renewable: `LIVE new <P> --ttl <minutes>` sets it (default 60), and each `LIVE check` and `LIVE touch <P>` starts it again, so a run that is in use never expires; run `LIVE touch <P>` during long stretches without steps (writing, the video).
    - Every exit after the run started (the proof is checked, a step or the checker failed, you report BLOCKED, the user stops) runs `LIVE down <P>`.
    - A crash or a compaction that skipped all of these is caught by the next `LIVE new <P>`, which first tears down every run of this proof not marked stopped.
12. **Stop only what you can identify.** Teardown signals a process only when it still has its recorded pid, start time and command line, checked again right before every signal (SIGKILL included), and the members of its group only while the recorded leader still leads it. A pid that now belongs to another process is noted and left alone, and so is a listener on a run port that isn't the run's. Nothing is killed by name or port. Once a teardown has begun, nothing else writes the run's record.

    **Threat model.** `live.mjs` guarantees three things. It never signals a process it can't confirm, right before that signal, is the run's: same pid, start time, command line and process group as recorded. It never deletes the run's data, logs, socket dir or `current` while anything of the run may still be alive; a process it can't account for counts as alive. It never loses a started process from the record: the child writes its pid file before it execs the command (and doesn't exec when that write fails), and a start that opened its log but left no pid file counts as possibly running. Whatever a teardown leaves alive is saved in `run.json` with its pid and start time, and every retry checks it again. Some races are out of scope, and the script doesn't try to win them: a pid reused within the same second with the same command line; a child that leaves its process group or daemonises; a process that changes its own pid, start time, command line or group to evade; and three or more processes taking over the same abandoned lock at the same instant. Locks are written whole before they take the lock name, an empty lock counts as held, and a process releases only a lock that still holds what it wrote. The takeover race leaves a `.lock.conflict` file, and the teardown that finds one ends `partial`. In each of those the script must not guess. The run ends `partial` with the data kept, and the reply names what is left and the retry command.

## Start (SQLite, tested)

The recipe the contract was proven with: Node, `node:sqlite`, a migrate script and `npm start`. Write it as `<P>/live/up.sh` with every `<…>` filled (inside the single quotes as is; a `'` in a path becomes `'\''`); for another engine, keep its shape and replace the database lines with the project's own, under rules 3–6.

```sh
#!/bin/sh
# Fresh live run of <slug> at <rev>. Prints the app URL. Stop: node '<skill dir>/scripts/live.mjs' down '<P>'
set -eu
SKILL='<skill dir>'; P='<P>'; REPO='<repo path>'
live() { node "$SKILL/scripts/live.mjs" "$@"; }
[ "$(cd "$REPO" && sh "$SKILL/scripts/rev.sh")" = '<rev>' ] || { echo 'the repo is not at <rev>' >&2; exit 1; }
out=$(live new "$P"); eval "$out"                       # L, RUN_ID, SOCK (quoted); earlier runs of this proof torn down
ok=0; trap '[ $ok = 1 ] || live down "$L"' EXIT; trap 'exit 130' INT TERM HUP
mkdir "$L/data"; DB="$L/data/app.db"
case "$DB" in "$L"/*) ;; *) exit 1 ;; esac               # rule 7: write only under this run
(cd "$REPO" && DB_PATH="$DB" npm run migrate)
sed "s/@RUN_ID@/$RUN_ID/g" "$P/live/seed.sql" > "$L/seed.sql"
sqlite3 "$DB" < "$L/seed.sql"
PORT=$(live port "$L")
live start "$L" app --port "$PORT" --cwd "$REPO" -- env DB_PATH="$DB" PORT="$PORT" npm start
live ready "$L" app --path / --marker "$RUN_ID"
ok=1; cat "$L/url"
```

`use.md` for it, paths quoted: `read: sqlite3 -header -markdown '<P>/live/current/data/app.db' "<query>"`, `reset: sqlite3 '<P>/live/current/data/app.db' < '<P>/live/current/seed.sql'`, `check: LIVE check '<P>'`, `touch: LIVE touch '<P>'`. The app doesn't answer → `LIVE ready` prints the log tail and the trap tears down; write the steps that needed it as Not yet shown with why.

## Walk the record

Run `LIVE check <P>` first. For each step: do it (with **browser** for a screen, `curl "$(cat <P>/live/current/url)/…"` for an API), then read the state with `use.md`'s read command and paste only the columns that matter into the step's `state` cell, the changed cells marked, the query under it as its replay. Take the screen after it settles. A step you can't do live (needs a real bank, a third party, a state the seed can't reach) gets `##### Not yet shown`: why, and the tests that cover it.

Replays name no port and no run id: they reach the run through `<P>/live/current`, so they run as written on any fresh run, once one is up. Every replay, a `curl` or state read as much as a screen, assumes `sh '<P>/live/up.sh'` ran first (it prints the URL to open); say so once above the first step.

## Re-check and replay

The run is torn down after the check, so a re-check of the same revision, a replay the user asks for and a redone step on Update each start a fresh run: `sh <P>/live/up.sh` (on Update, write it for the new revision first). The fresh run starts from the seed, so steps replay from the first one. The checker gets the same `use.md` and runs `LIVE check <P>` before anything that changes the run. After the merge, `LIVE down <P>`. A walkthrough with no live run (no UI or data) reruns its calls as written, with nothing to reset.

## Teardown

`LIVE down <P>` stops every run of this proof not marked stopped: in reverse order of start, each process that still has its recorded identity and its process group (rule 12), then the guard. It then checks that no recorded process, group member or run-port listener of the run is left, deletes `data/`, the logs, `url` and `$SOCK`, removes `current`, and sets `status: stopped`. Something left → `status: partial`: it deletes nothing then (data, logs, `$SOCK` and `current` stay for the retry) and prints what is left and the retry command; say both in the reply. A `--from` record is never touched.
