# Live run

A throwaway copy of the app that the walkthrough's record goes through: its own ports, its own data, synthetic seed only, stopped and removed when the proof is checked. Make runs one when the change touches a UI or data; an Update runs a new one at the new commit when a step changed. With `--from <services.md>` the record's services are the target instead, and nothing here starts or stops them.

`<L>` = `<P>/live/<run id>/`, `<run id>` = `<yyyymmdd-hhmmss>`, made with an exclusive `mkdir` (exists → a new id). Everything the run starts writes under `<L>`: data, logs, the seed, and the record `<L>/live.md`.

## Rules

- **Never the user's own.** Never connect to, reuse, stop or change a database, server or port you didn't start in this run: not the dev database, not a port in use, not an earlier run. A port in use is someone else's.
- **New every time.** Each run gets new ports, a new data directory and a new database. Never copy data out of a real database, the dev one included.
- **Loopback only.** Bind every server to `127.0.0.1`.
- **Synthetic seed only.** Seed through the repo's factories, fixtures or seed helpers, else plain SQL; made-up names, test accounts, no real personal data.
- **Record first, then start.** Write each process's block in `live.md` (status `starting`, its stop command) before you launch it; add its PID and start time once it runs.
- **Mutating requests only against it.** The run is disposable: steps may create, edit and delete freely there, and nowhere else.
- **Stop it all at the end.** Teardown leaves no process, port or data behind; only `live.md` stays, marked stopped, as the record of what ran.

## live.md

```markdown
# Live run <run id> · <repo> @ <commit>
status: running | stopped
app: http://127.0.0.1:<port>   (the URL the steps open)
read: <a command that prints the state, e.g. sqlite3 -header -markdown <L>/data/app.db "<query>">
reset: <a command that returns the data to the seed without restarting the app>
seed: <L>/seed.sql — <what it makes, in one line>
accounts: <test logins, or none>

## <name>   (one block per process: database server, app, worker)
command: <the exact command>
pid: <pid> · started <ps -o lstart= -p <pid>>
port: <port> · data: <dir> · log: <L>/<name>.log
stop: <the exact stop command>
```

## Start

1. **Find what the app needs.** Read, don't run: env templates, config loaders, compose files, the repo's test setup. List the database and each outside service; an outside API with no local double → a stub that answers on loopback, or leave it unset and say which steps that blocks.
2. **Ports.** For each server, a free port on `127.0.0.1` from 55600 up, checked with a bind test (`node -e "require('net').createServer().listen(<port>,'127.0.0.1',function(){this.close()})"` exits 0). Never a port the app's own config or the user's dev setup names.
3. **Database**, a new one under `<L>/data/`:

   | Kind | Start | Stop |
   |---|---|---|
   | SQLite | a new file `<L>/data/app.db`; point the app's path variable at it | (nothing runs) delete the file |
   | Postgres | `initdb -D <L>/data/pg -U postgres --auth=trust`, then `pg_ctl -D <L>/data/pg -l <L>/pg.log -o "-p <port> -h 127.0.0.1 -k <L>" start` | `pg_ctl -D <L>/data/pg stop -m fast` |
   | MySQL / MariaDB | `mysqld --initialize-insecure --datadir=<L>/data/mysql`, then `mysqld --datadir=<L>/data/mysql --port=<port> --bind-address=127.0.0.1 --socket=<L>/mysql.sock &` | `mysqladmin -S <L>/mysql.sock -u root shutdown` |
   | Anything else, or no local binary | Docker when its daemon answers: `docker run -d --name proof-<run id>-<name> -p 127.0.0.1:<port>:<container port> <image>:<repo's version>` | `docker rm -f proof-<run id>-<name>` |

   Use the major version the repo expects (CI config, compose file, `.tool-versions`). Wait until it accepts connections (≤ 30 s), else read its log, stop it and say so.
4. **Migrate and seed.** The repo's migrate command against this database only (check the URL before every write), then the seed for the record the walkthrough follows, saved as `<L>/seed.<ext>` with the case in a header comment. Make the seed a reset too: it empties the tables it fills, then inserts, in one transaction, so running it again returns the data to the start without restarting the app. Read back that the record is there.
5. **App.** The repo's run command (scripts `dev`/`start`/`serve`, Makefile, README), started from the repo with this run's database URL and port exported, detached and logging to `<L>/app.log`: `nohup env PROOF_LIVE_RUN=<L> <command> > <L>/app.log 2>&1 &`. The `PROOF_LIVE_RUN` label lets teardown find its children. Wait until it answers HTTP (≤ 120 s); it doesn't → read the log, tear down, and write the steps that needed it as Not yet shown with why.

## Walk the record

For each step: do it (with **browser** for a screen, `curl` for an API), then read the state with the `read:` command and paste only the columns that matter into the step's `state` cell, the changed cells marked, the query under it as its replay. Take the screen after it settles. A step you can't do live (needs a real bank, a third party, a state the seed can't reach) gets `##### Not yet shown`: why, and the tests that cover it.

## Teardown

After the checker has replayed the steps and its pass is merged (and the video, at `full`, is recorded):

1. Stop the app, then each server, with the stop commands in `live.md`, in reverse order of start.
2. Check: no process carries the label (`ps eww -A | grep PROOF_LIVE_RUN=<L>` finds only the grep), each recorded PID is gone, each port is free (`lsof -nP -iTCP:<port> -sTCP:LISTEN` prints nothing), no container named `proof-<run id>-*` is left (`docker ps -a`, when Docker was used).
3. Delete `<L>/data/`, the logs and any socket under `<L>`; keep `live.md` and the seed, set `status: stopped`.
4. Something would not stop → leave its block, say what is left and the command to retry in the reply. Never kill a process that isn't recorded in `live.md`.
