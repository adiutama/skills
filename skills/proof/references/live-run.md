# Live run

A live run is a throwaway copy of the app that the walkthrough's record goes through. It gets its own port and its own data, holds only a synthetic seed, and is stopped and removed when the proof is checked. Make starts one when the change touches a UI or data. A re-check, a replay and an Update each start a fresh one the same way. With `--from <services.md>`, that record's apps are the target, and nothing here starts or stops them.

**First, a skill that does it.** Look for an installed skill that sets up disposable local environments (new services, new data, seeded for a case) and that you may run yourself, not only the user. If you find one, use it and take its record as the run, as with `--from`, then stop the run the way that skill says. Otherwise, use the recipe below.

## Rules

- **Never the user's own.** Never connect to, reuse, stop or change a database, server or port the run didn't start. A port in use belongs to someone else.
- **Fresh every time.** Each run gets a new data dir from `mktemp` under `/tmp`, which keeps Unix socket paths short, and a free port. It listens on `127.0.0.1` only (set the app's host env or flag).
- **Its writes land in the run.** Find where the app really writes: env vars, the `.env*` files its loader reads, config defaults, migrate or seed on boot. Point it at `$D` in the way that wins, and never edit the user's `.env`. If you can't make that win, don't start; the steps go to Not yet shown with why. A service that only runs in a container isn't covered: its steps go to Not yet shown, or the user hands over a run with `--from`.
- **Synthetic seed, with a marker.** Use made-up names and test accounts only. The seed holds one marker record carrying `@RUN@`, on a page the app lists, and the walk never touches it. The app showing that record proves it reads this run's data. The seed is also the reset: it empties the tables it fills, then inserts.
- **Mutating requests only against it.**

## Start and stop

Write `<P>/live/up.sh`, `<P>/live/down.sh` and `<P>/live/seed.sql`, filling every `<…>` (a `'` in a path becomes `'\''`). The example is SQLite with `npm run migrate` and `npm start`. For another engine, replace the migrate and seed lines with the project's own, and start its server the same way inside `$D` on a free port.

```sh
#!/bin/sh
# up.sh: starts a fresh run and prints its URL. Stop it with down.sh.
set -eu
P='<P>'; REPO='<repo path>'; R="$P/live/run.md"
[ -f "$R" ] && ! grep -q '^STOPPED=' "$R" && { echo "a run is up: sh '$P/live/down.sh' first" >&2; exit 1; }
D=$(mktemp -d /tmp/proof-XXXXXX); RUN=${D#/tmp/proof-}; DB="$D/app.db"
PORT=$(node -e 's=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')
printf "RUN='%s'\nD='%s'\nDB='%s'\nURL='http://127.0.0.1:%s'\n" "$RUN" "$D" "$DB" "$PORT" > "$R"
trap '[ -n "${PID:-}" ] && kill -TERM -- "-$PID" 2>/dev/null; sleep 1; sh "$P/live/down.sh"' EXIT; trap 'exit 130' INT TERM HUP
(cd "$REPO" && DB_PATH="$DB" npm run -s migrate)
sed "s/@RUN@/$RUN/g" "$P/live/seed.sql" > "$D/seed.sql"; sqlite3 "$DB" < "$D/seed.sql"
cd "$REPO"; set -m                                  # the app gets its own process group
DB_PATH="$DB" PORT="$PORT" npm start > "$D/app.log" 2>&1 < /dev/null &
PID=$!; set +m; echo "PID='$PID'" >> "$R"
i=0; until curl -fsS "http://127.0.0.1:$PORT/<page with the marker>" 2>/dev/null | grep -q "$RUN"; do
  i=$((i+1)); [ $i -lt 60 ] && kill -0 "$PID" 2>/dev/null || { tail -20 "$D/app.log" >&2; exit 1; }; sleep 0.5
done
echo "CMD='$(ps -o lstart=,command= -p "$PID")'" >> "$R"
trap - EXIT; echo "http://127.0.0.1:$PORT"
```

```sh
#!/bin/sh
# down.sh: stops the run in run.md, but only while its pid has the recorded start time and command; then removes its data.
P='<P>'; R="$P/live/run.md"
[ -f "$R" ] && ! grep -q '^STOPPED=' "$R" || { echo 'no run is up'; exit 0; }
. "$R"; PID=${PID:-}; CMD=${CMD:-}
same() { [ -n "$PID" ] && [ -n "$CMD" ] && [ "$(ps -o lstart=,command= -p "$PID" 2>/dev/null)" = "$CMD" ]; }
for sig in TERM TERM TERM TERM KILL; do same || break; kill -"$sig" -- "-$PID" 2>/dev/null; sleep 1; done
left=$( { [ -n "$PID" ] && { kill -0 "$PID" 2>/dev/null && echo "$PID"; pgrep -g "$PID"; }; lsof -nP -tiTCP:"${URL##*:}" -sTCP:LISTEN; } 2>/dev/null | sort -u)
[ -z "$left" ] || { printf 'still running: %s\ndata kept in %s; nothing removed\n' "$(echo $left)" "$D" >&2; exit 1; }
rm -rf "$D"; echo "STOPPED='$(date '+%F %T')'" >> "$R"; echo stopped
```

`up.sh` traps every exit until the app shows the marker, so a failed step or Ctrl-C while starting stops it. From then on, every exit runs `sh '<P>/live/down.sh'`: the proof is checked, a step or the checker failed, you report BLOCKED, or the user stops. `<P>/live/run.md` is the record: what was started (pid, start time and command), the port, the data path, and `STOPPED=` once it's gone.

## Use it

Every replay reads the record first, so it works on any fresh run: `. '<P>/live/run.md'; curl "$URL/…"`. To read the state, use `. '<P>/live/run.md'; sqlite3 -header -markdown "$DB" "<query>"` and paste only the columns that matter into the step's `state` cell, with the changed cells marked and the query under it. To reset, use `. '<P>/live/run.md'; sqlite3 "$DB" < "$D/seed.sql"`. To check before a step, use `. '<P>/live/run.md'; curl -fsS "$URL/<page>" | grep -q "$RUN"`; when it fails, stop using the run and start a fresh one. Say once above the first step that replays need `sh '<P>/live/up.sh'` first. A step you can't do live (a real bank, a third party, a state the seed can't reach) gets `##### Not yet shown`, with why and the tests that cover it.

## Known limits

These are written down, not engineered away. A pid reused by a process with the same start second and command line would pass the check. A child that leaves the app's process group, or daemonises, isn't stopped. If `ps`, `pgrep` or `lsof` is broken or missing, the "is anything left" check can't see what is there. When anything at teardown is uncertain (`down.sh` exits 1, or you doubt its output), leave the data, write what is still running in the proof's Limits & gaps, and tell the user the pids, the port and `sh '<P>/live/down.sh'` to retry.
