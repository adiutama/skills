// Live-run safety (references/live-run.md): real processes on loopback, because what is under test
// is process groups, signals and listeners, which no cheaper level can show. About 15 s in total.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const LIVE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'live.mjs');
const live = (...a) => spawnSync(process.execPath, [LIVE, ...a], { encoding: 'utf8' });
const liveEnv = (env, ...a) => spawnSync(process.execPath, [LIVE, ...a], { encoding: 'utf8', env: { ...process.env, ...env } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const listening = (port) => spawnSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8' }).stdout.trim();

// A tiny app: answers every request with MARK, and starts a child so the process group has two members.
const APP = `import http from 'node:http'; import { spawn } from 'node:child_process';
spawn('sleep', ['300'], { stdio: 'ignore' });
http.createServer((q, s) => s.end('run ' + process.env.MARK)).listen(Number(process.env.PORT), '127.0.0.1');
if (process.env.SIDE) http.createServer(() => {}).listen(Number(process.env.SIDE), process.env.SIDE_HOST);`;

// `new` prints shell assignments with single-quoted values.
const vars = (out) => Object.fromEntries(out.trim().split('\n').map((l) => {
  const i = l.indexOf('=');
  return [l.slice(0, i), l.slice(i + 1).replace(/^'|'$/g, '').replace(/'\\''/g, "'")];
}));

const made = [];
after(() => { for (const d of made) live('down', path.join(d, 'P')); }); // a failed assertion leaves nothing running

function proof() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'live-test-'));
  made.push(d);
  fs.writeFileSync(path.join(d, 'app.mjs'), APP);
  fs.mkdirSync(path.join(d, 'P'));
  return d;
}

function up(d, { mark, ttl = 5, side = [], env = {} } = {}) {
  const n = liveEnv(env, 'new', path.join(d, 'P'), '--ttl', String(ttl));
  assert.equal(n.status, 0, n.stderr);
  const v = vars(n.stdout);
  const port = live('port', v.L).stdout.trim();
  const s = live('start', v.L, 'app', '--port', port, '--cwd', d, '--', 'env', `MARK=${mark ?? v.RUN_ID}`, `PORT=${port}`, ...side, process.execPath, 'app.mjs');
  assert.equal(s.status, 0, s.stderr);
  return { ...v, port: Number(port), run: () => JSON.parse(fs.readFileSync(path.join(v.L, 'run.json'), 'utf8')) };
}

const pids = (r) => r.run().procs.map((p) => p.pid);
const group = (pgid) => spawnSync('ps', ['-A', '-o', 'pid=,pgid='], { encoding: 'utf8' }).stdout.split('\n')
  .map((l) => l.trim().split(/\s+/).map(Number)).filter(([p, g]) => p && g === pgid);

function assertGone(r) {
  const run = r.run();
  assert.equal(run.status, 'stopped', JSON.stringify(run.left));
  for (const p of run.procs) { assert.ok(!alive(p.pid), `${p.name} ${p.pid} stopped`); assert.equal(group(p.pgid).length, 0, `group ${p.pgid} empty`); }
  assert.equal(listening(r.port), '', 'port free');
  assert.ok(!fs.existsSync(r.SOCK), 'socket dir removed');
  assert.ok(!fs.existsSync(path.join(r.L, 'app.log')), 'logs removed');
  assert.ok(fs.existsSync(path.join(r.L, 'live.md')), 'the record stays');
}

test('a run is unique, loopback, ready only with its marker, and teardown leaves nothing', () => {
  const d = proof();
  const r = up(d);
  assert.match(r.RUN_ID, /^\d{8}-\d{6}-[0-9a-f]{6}$/, 'run id carries a random suffix');
  assert.match(r.SOCK, /^\/tmp\/proof-\w{6}$/);
  assert.ok(`${r.SOCK}/.s.PGSQL.65535.lock`.length <= 103, 'socket path fits macOS');
  const rd = live('ready', r.L, 'app', '--path', '/', '--marker', r.RUN_ID);
  assert.equal(rd.status, 0, rd.stderr);
  assert.equal(fs.readFileSync(path.join(d, 'P/live/current/url'), 'utf8').trim(), `http://127.0.0.1:${r.port}`, 'replays find the port through current/url');
  assert.equal(live('check', path.join(d, 'P')).status, 0);
  const dn = live('down', path.join(d, 'P'));
  assert.equal(dn.status, 0, dn.stdout + dn.stderr);
  assertGone(r);
  assert.ok(!fs.existsSync(path.join(d, 'P/live/current')), 'current points at no stopped run');
});

test('a command line that changes after start (env execs, the app sets its title) still counts as the recorded process', () => {
  const d = proof();
  fs.writeFileSync(path.join(d, 'titled.mjs'), `process.title = 'npm start';\n${APP}`);
  const n = live('new', path.join(d, 'P'));
  const v = vars(n.stdout);
  const port = live('port', v.L).stdout.trim();
  const s = live('start', v.L, 'app', '--port', port, '--cwd', d, '--', 'env', `MARK=${v.RUN_ID}`, `PORT=${port}`, process.execPath, 'titled.mjs');
  assert.equal(s.status, 0, s.stderr);
  assert.equal(live('ready', v.L, 'app', '--path', '/', '--marker', v.RUN_ID).status, 0);
  const r = { ...v, port: Number(port), run: () => JSON.parse(fs.readFileSync(path.join(v.L, 'run.json'), 'utf8')) };
  assert.equal(r.run().procs[1].cmd, 'npm start', 'the settled command line is recorded');
  assert.equal(live('down', v.L).status, 0);
  assertGone(r);
});

test('an app that does not show the run marker is not ready (it reads other data)', () => {
  const d = proof();
  const r = up(d, { mark: 'someone-elses-data' });
  const rd = live('ready', r.L, 'app', '--path', '/', '--marker', r.RUN_ID, '--timeout', '5');
  assert.equal(rd.status, 1);
  assert.match(rd.stderr, /without the run marker/);
  live('down', r.L);
  assertGone(r);
});

test('a side listener off loopback or off the run\'s ports fails readiness (e.g. MySQL X Plugin on *:33060)', () => {
  for (const host of ['0.0.0.0', '127.0.0.1']) {
    const d = proof();
    const r = up(d, { side: [`SIDE=${55990 + (host === '0.0.0.0' ? 0 : 1)}`, `SIDE_HOST=${host}`] });
    const rd = live('ready', r.L, 'app', '--path', '/', '--marker', r.RUN_ID, '--timeout', '5');
    assert.equal(rd.status, 1, host);
    assert.match(rd.stderr, /also listens on .*:5599\d: only 127\.0\.0\.1 on this run's ports/);
    live('down', r.L);
    assertGone(r);
  }
});

for (const [name, script] of [
  ['SIGINT', 'sleep 30'],
  ['a failing step', 'false'],
]) {
  test(`the start script tears the run down on ${name}`, async () => {
    const d = proof();
    // The recipe's shape (live-run.md § SQLite): trap, then steps after the app started.
    fs.writeFileSync(path.join(d, 'up.sh'), `set -eu
out=$(node ${LIVE} new ${d}/P); eval "$out"
ok=0; trap '[ $ok = 1 ] || node ${LIVE} down "$L"' EXIT; trap 'exit 130' INT TERM HUP
PORT=$(node ${LIVE} port "$L")
node ${LIVE} start "$L" app --port "$PORT" --cwd ${d} -- env MARK=$RUN_ID PORT=$PORT node app.mjs
echo started
${script}
ok=1
`);
    const sh = spawn('sh', [path.join(d, 'up.sh')], { stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    let outp = '';
    sh.stdout.on('data', (c) => (outp += c));
    while (!outp.includes('started') && sh.exitCode === null) await sleep(100);
    if (name === 'SIGINT') { await sleep(300); process.kill(-sh.pid, 'SIGINT'); } // Ctrl-C: the whole foreground group
    const code = await new Promise((res) => (sh.exitCode !== null ? res(sh.exitCode) : sh.on('exit', res)));
    assert.notEqual(code, 0);
    const L = fs.readdirSync(path.join(d, 'P/live')).map((x) => path.join(d, 'P/live', x)).find((x) => fs.existsSync(path.join(x, 'run.json')));
    const run = JSON.parse(fs.readFileSync(path.join(L, 'run.json'), 'utf8'));
    assertGone({ L, SOCK: run.sock, port: run.ports[0], run: () => JSON.parse(fs.readFileSync(path.join(L, 'run.json'), 'utf8')) });
  });
}

test('the guard tears the run down on a signal and when the run expires', async () => {
  for (const how of ['SIGTERM', 'expired']) {
    const d = proof();
    const r = up(d, { ttl: how === 'expired' ? 0.03 : 5 });
    assert.equal(live('ready', r.L, 'app').status, 0);
    if (how === 'SIGTERM') process.kill(r.run().procs[0].pid, 'SIGTERM');
    for (let i = 0; i < 100 && r.run().status !== 'stopped'; i++) await sleep(100);
    assertGone(r);
  }
});

test('a new run cleans this proof\'s run left running by a crash, after checking it is the same process', async () => {
  const d = proof();
  const old = up(d);
  assert.equal(live('ready', old.L, 'app').status, 0);
  process.kill(old.run().procs[0].pid, 'SIGKILL'); // the guard died with the crash; the app is still up
  const app = old.run().procs[1];
  assert.ok(alive(app.pid));
  const fresh = up(d);
  assert.notEqual(fresh.L, old.L);
  assert.equal(old.run().status, 'stopped');
  assert.ok(!alive(app.pid) && !group(app.pgid).length, 'the old app and its child are gone');
  assert.equal(fs.readlinkSync(path.join(d, 'P/live/current')), fresh.RUN_ID);
  live('down', fresh.L);
  assertGone(old); // its port may have gone to the fresh run, so check once both are down
  assertGone(fresh);
});

test('a process on a recorded port or pid without the recorded identity is neither trusted nor stopped', async () => {
  const d = proof();
  const r = up(d);
  assert.equal(live('ready', r.L, 'app', '--path', '/', '--marker', r.RUN_ID).status, 0);
  // The run's app dies; someone else's server takes its port, serving the same page.
  const app = r.run().procs[1];
  process.kill(-app.pgid, 'SIGKILL');
  while (listening(r.port)) await sleep(50);
  await sleep(1100); // ps start times have 1 s resolution; a reused pid is never this quick
  const fake = spawn(process.execPath, ['app.mjs'], { cwd: d, env: { ...process.env, MARK: r.RUN_ID, PORT: String(r.port) }, stdio: 'ignore', detached: true });
  while (!listening(r.port)) await sleep(50);
  const ck = live('check', r.L);
  assert.equal(ck.status, 1);
  assert.match(ck.stderr, /not running as recorded|not this run's/);
  // A record whose pid now belongs to that stranger (pid reuse) doesn't let teardown touch it.
  const run = r.run();
  run.procs[1] = { ...run.procs[1], pid: fake.pid, pgid: fake.pid };
  fs.writeFileSync(path.join(r.L, 'run.json'), JSON.stringify(run));
  const dn = live('down', r.L);
  assert.match(dn.stdout, /is now another process .*left alone/);
  assert.ok(alive(fake.pid), 'the stranger keeps running');
  assert.equal(listening(r.port), String(fake.pid));
  process.kill(-fake.pid, 'SIGKILL');
  await new Promise((res) => fake.on('exit', res));
  assert.equal(r.run().status, 'stopped');
});

// ---------- round 2 ----------

test('(1) identity is checked again right before every signal: a listener pid reused after SIGTERM gets no SIGKILL', async () => {
  const { stopProc } = await import(LIVE);
  // The leader ignores SIGTERM; the listener dies on it and its pid is at once reused by a stranger.
  const table = new Map([
    [100, { pid: 100, pgid: 100, lstart: 'Thu Dec 10 12:00:00 2026', cmd: 'npm start' }],
    [101, { pid: 101, pgid: 100, lstart: 'Thu Dec 10 12:00:00 2026', cmd: 'node server.js' }],
  ]);
  const sent = [];
  const fake = {
    ident: (pid) => table.get(pid) ?? null,
    groupMembers: (pgid) => [...table.values()].filter((p) => p.pgid === pgid).map((p) => p.pid),
    kill: (pid, sig) => {
      sent.push(`${pid} ${sig}`);
      if (pid === 101 && sig === 'SIGTERM') table.set(101, { pid: 101, pgid: 900, lstart: 'Thu Dec 10 12:00:03 2026', cmd: 'someone else' });
      if (sig === 'SIGKILL') table.delete(pid);
    },
    pause: () => {},
  };
  const p = { name: 'app', pid: 100, pgid: 100, lstart: 'Thu Dec 10 12:00:00 2026', cmd: 'npm start',
    listener: { pid: 101, lstart: 'Thu Dec 10 12:00:00 2026', cmd: 'node server.js' } };
  const left = []; const notes = [];
  stopProc(p, left, notes, fake);
  assert.deepEqual(sent, ['100 SIGTERM', '101 SIGTERM', '100 SIGKILL']);
  assert.equal(table.get(101).cmd, 'someone else', 'the stranger was never signalled');
  assert.deepEqual(left, []);
});

// An app whose command line changes on SIGUSR2, after it was recorded and found ready.
const RETITLE = `process.on('SIGUSR2', () => { process.title = 'renamed by itself'; });\n${APP}`;

test('(2) while anything of the run is left running, teardown deletes nothing; the retry cleans up', async () => {
  const d = proof();
  fs.writeFileSync(path.join(d, 'app.mjs'), RETITLE);
  const r = up(d);
  assert.equal(live('ready', r.L, 'app', '--path', '/', '--marker', r.RUN_ID).status, 0);
  fs.mkdirSync(path.join(r.L, 'data')); fs.writeFileSync(path.join(r.L, 'data/app.db'), 'x');
  const app = r.run().procs[1];
  process.kill(app.pid, 'SIGUSR2');
  await sleep(200);
  const dn = live('down', r.L);
  assert.equal(dn.status, 1);
  assert.match(dn.stdout, /partial[\s\S]*command line is now "renamed by itself"[\s\S]*files kept; retry/);
  assert.ok(alive(app.pid), 'not signalled: it no longer matches the record');
  for (const f of ['data/app.db', 'app.log', 'url']) assert.ok(fs.existsSync(path.join(r.L, f)), `${f} kept`);
  assert.ok(fs.existsSync(r.SOCK), 'socket dir kept');
  assert.equal(fs.readlinkSync(path.join(d, 'P/live/current')), r.RUN_ID, 'current kept');
  process.kill(-app.pgid, 'SIGKILL'); // the user stops it by hand
  while (group(app.pgid).length) await sleep(50);
  assert.equal(live('down', r.L).status, 0);
  assertGone(r);
  assert.ok(!fs.existsSync(path.join(r.L, 'data')), 'data removed on the retry');
});

test('(3) nothing but teardown writes a run once it is stopping or stopped, and the guard takes over an abandoned teardown', async () => {
  const d = proof();
  const r = up(d);
  assert.equal(live('down', r.L).status, 0);
  const before = fs.readFileSync(path.join(r.L, 'run.json'), 'utf8');
  for (const args of [['port', r.L], ['start', r.L, 'late', '--', 'sleep', '30'], ['ready', r.L, 'app'], ['touch', r.L]]) {
    const x = live(...args);
    assert.notEqual(x.status, 0, args[0]);
    assert.match(x.stderr, /is stopped|no process named|no live run/, args[0]);
  }
  assert.equal(fs.readFileSync(path.join(r.L, 'run.json'), 'utf8'), before, 'the stopped record is untouched');

  // A teardown that died mid-way: status stopping, lock owner gone, app still up.
  const d2 = proof();
  const r2 = up(d2);
  assert.equal(live('ready', r2.L, 'app').status, 0);
  const gone = spawnSync('sh', ['-c', 'echo $$'], { encoding: 'utf8' }).stdout.trim(); // a pid that has exited
  fs.writeFileSync(path.join(r2.L, '.down.lock'), `${gone} Thu Jan 1 00:00:00 1970`);
  const run = r2.run(); run.status = 'stopping'; fs.writeFileSync(path.join(r2.L, 'run.json'), JSON.stringify(run));
  for (let i = 0; i < 100 && r2.run().status !== 'stopped'; i++) await sleep(100);
  assertGone(r2);
  assert.match(fs.readFileSync(path.join(r2.L, 'run.json'), 'utf8'), /"status": "stopped"/);
});

// ---------- the up.sh template from live-run.md, run as written ----------

const TEMPLATE = (() => {
  const md = fs.readFileSync(path.join(path.dirname(LIVE), '../references/live-run.md'), 'utf8');
  return md.slice(md.indexOf('```sh\n') + 6, md.indexOf('\n```', md.indexOf('```sh\n')));
})();

// A git repo with a SQLite app the recipe fits, in a folder whose path has spaces.
function recipe() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'live test '));
  made.push(base);
  const repo = path.join(base, 'my app'); const P = path.join(base, 'P');
  fs.mkdirSync(repo); fs.mkdirSync(path.join(P, 'live'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ type: 'module', scripts: { migrate: 'node migrate.mjs', start: 'node server.mjs' } }));
  fs.writeFileSync(path.join(repo, 'migrate.mjs'), `import { DatabaseSync } from 'node:sqlite';
new DatabaseSync(process.env.DB_PATH).exec('CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT); CREATE TABLE proof_run (id TEXT)');`);
  fs.writeFileSync(path.join(repo, 'server.mjs'), `import http from 'node:http'; import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync(process.env.DB_PATH);
http.createServer((q, s) => s.end(JSON.stringify({ items: db.prepare('SELECT * FROM items').all(), run: db.prepare('SELECT id FROM proof_run').all() })))
  .listen(Number(process.env.PORT), '127.0.0.1');`);
  spawnSync('sh', ['-c', 'git init -q && git add -A && git -c user.name=t -c user.email=t@t commit -qm app'], { cwd: repo });
  const rev = spawnSync('sh', [path.join(path.dirname(LIVE), 'rev.sh')], { cwd: repo, encoding: 'utf8' }).stdout.trim();
  // The marker has a table of its own; the walk only touches items.
  fs.writeFileSync(path.join(P, 'live/seed.sql'), "BEGIN; DELETE FROM items; DELETE FROM proof_run;\nINSERT INTO items VALUES (1, 'Test item');\nINSERT INTO proof_run VALUES ('@RUN_ID@');\nCOMMIT;\n");
  const fill = { '<skill dir>': path.resolve(path.dirname(LIVE), '..'), '<P>': P, '<repo path>': repo, '<rev>': rev, '<slug>': 'demo' };
  const sh = TEMPLATE.replace(/<skill dir>|<P>|<repo path>|<rev>|<slug>/g, (m) => fill[m]);
  assert.ok(!/<[a-z ]+>/.test(sh), 'every placeholder filled');
  fs.writeFileSync(path.join(P, 'live/up.sh'), sh);
  return { P, repo, upsh: path.join(P, 'live/up.sh') };
}

test('(4) the up.sh template and the output of new work from paths with spaces', () => {
  const { P, upsh } = recipe();
  const u = spawnSync('sh', [upsh], { encoding: 'utf8' });
  assert.equal(u.status, 0, u.stdout + u.stderr);
  const url = u.stdout.trim().split('\n').pop();
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
  const L = fs.realpathSync(path.join(P, 'live/current'));
  assert.ok(L.includes(' '), 'the run folder has a space in its path');
  assert.equal(live('check', P).status, 0);
  assert.equal(live('down', P).status, 0);
  const run = JSON.parse(fs.readFileSync(path.join(L, 'run.json'), 'utf8'));
  assertGone({ L, SOCK: run.sock, port: run.ports[0], run: () => JSON.parse(fs.readFileSync(path.join(L, 'run.json'), 'utf8')) });
});

test('(W7) the walk may change every other row: the marker sits in its own table, so check still passes', () => {
  const { P, upsh } = recipe();
  assert.equal(spawnSync('sh', [upsh]).status, 0);
  const db = path.join(P, 'live/current/data/app.db');
  const sql = (q) => spawnSync('sqlite3', [db, q], { encoding: 'utf8' });
  assert.equal(sql("UPDATE items SET name = 'renamed'; INSERT INTO items VALUES (2, 'new'); DELETE FROM items WHERE id = 1;").status, 0);
  assert.equal(live('check', P).status, 0, 'other rows changed, marker untouched');
  assert.equal(spawnSync('sh', ['-c', `sqlite3 "${db}" < "${path.join(P, 'live/current/seed.sql')}"`]).status, 0, 'reset');
  assert.equal(live('check', P).status, 0, 'reset puts the marker back with this run id');
  sql('DELETE FROM proof_run;');
  const ck = live('check', P);
  assert.equal(ck.status, 1, 'a walk that touches the marker record breaks every later check');
  assert.match(ck.stderr, /without the run marker/);
  live('down', P);
});

test('(W8, N7) the run time is renewable: check and touch push the expiry, and without them the guard tears down', async () => {
  const d = proof();
  const clockFile = path.join(d, 'clock'); // milliseconds added to the clock of every live.mjs started with it
  const env = { PROOF_LIVE_CLOCK_FILE: clockFile, PROOF_LIVE_TICK_MS: '50' };
  const at = (min) => fs.writeFileSync(clockFile, String(min * 60e3));
  at(0);
  const r = up(d, { ttl: 60, env });
  assert.equal(live('ready', r.L, 'app', '--path', '/', '--marker', r.RUN_ID).status, 0);
  at(50); assert.equal(liveEnv(env, 'check', r.L).status, 0); // renews to 110
  at(100); assert.equal(liveEnv(env, 'touch', r.L).status, 0); // renews to 160
  at(150); await sleep(300);
  assert.equal(r.run().status, 'running', 'still up at 150 min: renewed twice');
  at(161);
  for (let i = 0; i < 60 && r.run().status !== 'stopped'; i++) await sleep(50);
  assertGone(r);
});

// ---------- round 4 ----------

const fakeSys = (rows, onKill = () => {}) => {
  const table = new Map(rows.map((r) => [r.pid, r]));
  const sent = [];
  return { table, sent, sys: {
    ident: (pid) => table.get(pid) ?? null,
    groupMembers: (pgid) => [...table.values()].filter((p) => p.pgid === pgid).map((p) => p.pid),
    kill: (pid, sig) => { sent.push(`${pid} ${sig}`); onKill(table, pid, sig); },
    pause: () => {},
  } };
};
const T0 = 'Thu Dec 10 12:00:00 2026';

test('(R5) a target that changes its command line on SIGTERM and keeps running counts as alive: no SIGKILL, left, so the data stays', async () => {
  const { stopProc } = await import(LIVE);
  const f = fakeSys([{ pid: 100, pgid: 100, lstart: T0, cmd: 'node server.js' }],
    (t, pid, sig) => { if (sig === 'SIGTERM') t.set(pid, { ...t.get(pid), cmd: 'server: shutting down' }); });
  const left = [];
  stopProc({ name: 'app', pid: 100, pgid: 100, lstart: T0, cmd: 'node server.js' }, left, [], f.sys);
  assert.deepEqual(f.sent, ['100 SIGTERM'], 'not confirmed any more, so never SIGKILLed');
  assert.equal(left.length, 1);
  assert.match(left[0], /still running but changed its command line or process group while stopping/);
});

test('(R6) a group member is signalled only while its own group is the recorded one; our child only while unreaped', async () => {
  const { stopProc, stopOwnChild } = await import(LIVE);
  // groupMembers listed 42, but by the time it is read its group is 42, not 100 (it left, or the pid is someone else's).
  const f = fakeSys([{ pid: 100, pgid: 100, lstart: T0, cmd: 'npm start' }],
    (t, pid) => { if (pid === 100) t.delete(100); });
  const members = f.sys.groupMembers;
  f.sys.groupMembers = (pgid) => (pgid === 100 && f.table.has(100) ? [...members(pgid), 42] : members(pgid));
  f.table.set(42, { pid: 42, pgid: 42, lstart: T0, cmd: 'someone else' });
  stopProc({ name: 'app', pid: 100, pgid: 100, lstart: T0, cmd: 'npm start' }, [], [], f.sys);
  assert.ok(!f.sent.some((x) => x.startsWith('42 ')), `42 never signalled (${f.sent})`);

  // stopOwnChild: reaped after SIGTERM → no SIGKILL; still unreaped → SIGKILL to its group.
  for (const [reapOnTerm, want] of [[true, ['-7 SIGTERM']], [false, ['-7 SIGTERM', '-7 SIGKILL']]]) {
    const child = { pid: 7, exitCode: null, signalCode: null };
    const sent = [];
    await stopOwnChild(child, { kill: (pid, sig) => { sent.push(`${pid} ${sig}`); if (sig === 'SIGKILL' || reapOnTerm) child.signalCode = sig; }, wait: async () => {} });
    assert.deepEqual(sent, want);
  }
});

test('(R7) concurrent writers never crash on the lock, and an entry that never got its identity keeps the run partial via its pid file', async () => {
  const d = proof();
  const r = up(d);
  const runs = Array.from({ length: 24 }, () => new Promise((res) => {
    const c = spawn(process.execPath, [LIVE, 'touch', r.L], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = ''; c.stderr.on('data', (x) => (err += x)); c.on('exit', (code) => res({ code, err }));
  }));
  for (const x of await Promise.all(runs)) assert.equal(x.code, 0, x.err);
  assert.ok(!fs.readdirSync(r.L).some((f) => f.startsWith('.state.lock')), 'no lock left behind');

  // A start that died after spawning: entry without pid, but the child's pid file is there and it runs.
  const orphan = spawn('sleep', ['30'], { detached: true, stdio: 'ignore' });
  const run = r.run(); run.procs.push({ name: 'late', argv: ['sleep', '30'], cwd: d, status: 'starting', port: null, log: path.join(r.L, 'late.log') });
  fs.writeFileSync(path.join(r.L, 'run.json'), JSON.stringify(run));
  fs.writeFileSync(path.join(r.L, 'late.pid'), `${orphan.pid}\n`);
  fs.mkdirSync(path.join(r.L, 'data')); fs.writeFileSync(path.join(r.L, 'data/app.db'), 'x');
  const dn = live('down', r.L);
  assert.equal(dn.status, 1);
  assert.match(dn.stdout, /late: started but never recorded with its identity; pid \d+/);
  assert.ok(alive(orphan.pid), 'not signalled');
  assert.ok(fs.existsSync(path.join(r.L, 'data/app.db')), 'data kept');
  process.kill(-orphan.pid, 'SIGKILL');
  await new Promise((res) => orphan.on('exit', res));
  assert.equal(live('down', r.L).status, 0, 'the retry settles it');
});

test('(R8) the guard decides expiry again under the lock: a renewal that wins the race keeps the run', async () => {
  const d = proof();
  const clockFile = path.join(d, 'clock');
  const env = { PROOF_LIVE_CLOCK_FILE: clockFile, PROOF_LIVE_TICK_MS: '50' };
  fs.writeFileSync(clockFile, '0');
  const r = up(d, { ttl: 60, env });
  assert.equal(live('ready', r.L, 'app').status, 0);
  // Hold the record lock as a renewal would, let the guard see an old expiry, renew, then release.
  const lockF = path.join(r.L, '.state.lock');
  const lstart = spawnSync('ps', ['-o', 'lstart=', '-p', String(process.pid)], { encoding: 'utf8' }).stdout.trim().split(/\s+/).join(' ');
  fs.writeFileSync(lockF, `${process.pid} ${lstart}`, { flag: 'wx' });
  fs.writeFileSync(clockFile, String(61 * 60e3)); // past the 60 min expiry
  await sleep(400); // the guard has seen it and waits for the lock
  const run = r.run(); run.expires = new Date(Date.now() + 121 * 60e3).toISOString();
  fs.writeFileSync(path.join(r.L, 'run.json'), JSON.stringify(run));
  fs.rmSync(lockF);
  await sleep(500);
  assert.equal(r.run().status, 'running', 'the renewal won');
  assert.ok(alive(r.run().procs[0].pid), 'the guard keeps guarding');
  assert.ok(alive(r.run().procs[1].pid), 'the app keeps running');
  live('down', r.L);
  assertGone(r);
});

// ---------- round 5 ----------

test('(R9) no pid file, no command: an unwritable pid file stops the exec, and a start that left a log but no pid file ends partial', async () => {
  const d = proof();
  const r = up(d);
  fs.mkdirSync(path.join(r.L, 'job.pid')); // the child can't write its pid file
  const ran = path.join(d, 'ran');
  const st = live('start', r.L, 'job', '--cwd', d, '--', 'sh', '-c', `touch '${ran}'; sleep 30`);
  assert.equal(st.status, 1);
  assert.match(st.stderr, /exited at once/);
  await sleep(200);
  assert.ok(!fs.existsSync(ran), 'the command never ran');
  fs.rmSync(path.join(r.L, 'job.pid'), { recursive: true });

  // An entry whose start opened its log and then died before any pid file was written.
  const run = r.run(); run.procs.push({ name: 'ghost', argv: ['x'], cwd: d, status: 'starting', port: null, log: path.join(r.L, 'ghost.log') });
  fs.writeFileSync(path.join(r.L, 'run.json'), JSON.stringify(run));
  fs.writeFileSync(path.join(r.L, 'ghost.log'), '');
  fs.mkdirSync(path.join(r.L, 'data')); fs.writeFileSync(path.join(r.L, 'data/app.db'), 'x');
  const dn = live('down', r.L);
  assert.equal(dn.status, 1);
  assert.match(dn.stdout, /ghost: its start opened .* but left no pid file, so it may have started/);
  assert.ok(fs.existsSync(path.join(r.L, 'data/app.db')), 'data kept');
});

test('(R10) the lock is published whole, an empty lock is held, only your own lock is released, and a detected double owner keeps the files', async () => {
  const { acquire, holds, release } = await import(LIVE);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'live-lock-'));
  const f = path.join(dir, 'x.lock');
  fs.writeFileSync(f, '');
  assert.equal(acquire(f), null, 'an empty lock counts as held');
  fs.rmSync(f);
  const mine = acquire(f);
  assert.ok(mine && fs.readFileSync(f, 'utf8') === mine && holds(f, mine), 'written whole before it has the lock name');
  fs.writeFileSync(f, 'someone else');
  release(f, mine);
  assert.equal(fs.readFileSync(f, 'utf8'), 'someone else', 'a lock that is no longer ours is not removed');
  assert.deepEqual(fs.readdirSync(dir), ['x.lock'], 'no temp file left');

  const d = proof();
  const r = up(d);
  const writers = Array.from({ length: 40 }, () => new Promise((res) => spawn(process.execPath, [LIVE, 'touch', r.L], { stdio: 'ignore' }).on('exit', res)));
  assert.ok((await Promise.all(writers)).every((c) => c === 0));
  assert.ok(!fs.readdirSync(r.L).some((x) => x.includes('.lock')), 'no lock, temp or conflict file after 40 parallel writers');
  // The accepted 3+-takeover race, once detected, keeps the files for a retry.
  fs.writeFileSync(path.join(r.L, '.state.lock.conflict'), 'moved a live lock aside and could not put it back\n');
  fs.mkdirSync(path.join(r.L, 'data')); fs.writeFileSync(path.join(r.L, 'data/app.db'), 'x');
  const dn = live('down', r.L);
  assert.equal(dn.status, 1);
  assert.match(dn.stdout, /not ours alone .*nothing deleted, retry/);
  assert.ok(fs.existsSync(path.join(r.L, 'data/app.db')), 'data kept');
  assert.equal(live('down', r.L).status, 0, 'the retry runs under a clean lock');
  assertGone(r);
});

test('(R11) a process left alive by one teardown is remembered by its identity: the retry stays partial until it is gone', async () => {
  const d = proof();
  // A worker in the app's group that leaves the group on SIGTERM and keeps running.
  fs.writeFileSync(path.join(d, 'app.mjs'), `import { spawn as spawnWorker } from 'node:child_process';
spawnWorker('perl', ['-e', 'use POSIX; $SIG{TERM} = sub { POSIX::setsid() }; sleep 1 while 1'], { stdio: 'ignore' });
${APP}`);
  const r = up(d);
  assert.equal(live('ready', r.L, 'app', '--path', '/', '--marker', r.RUN_ID).status, 0);
  await sleep(200);
  const app = r.run().procs[1];
  const worker = group(app.pgid).map(([p]) => p).find((p) => spawnSync('ps', ['-o', 'command=', '-p', String(p)], { encoding: 'utf8' }).stdout.includes('perl'));
  assert.ok(worker, 'the worker runs in the app group');
  fs.mkdirSync(path.join(r.L, 'data')); fs.writeFileSync(path.join(r.L, 'data/app.db'), 'x');
  const first = live('down', r.L);
  assert.equal(first.status, 1, first.stdout);
  assert.ok(alive(worker), 'not signalled once it left the group');
  assert.ok(r.run().unresolved.some((u) => u.pid === worker && u.lstart), 'its identity is in run.json');
  const second = live('down', r.L);
  assert.equal(second.status, 1, 'the retry still sees it');
  assert.match(second.stdout, new RegExp(`pid ${worker} .*left by an earlier teardown, still runs`));
  assert.ok(fs.existsSync(path.join(r.L, 'data/app.db')), 'data kept on the retry');
  process.kill(worker, 'SIGKILL');
  while (alive(worker)) await sleep(50);
  assert.equal(live('down', r.L).status, 0, 'gone → stopped');
  assert.ok(!fs.existsSync(path.join(r.L, 'data')), 'only now the data goes');
});
