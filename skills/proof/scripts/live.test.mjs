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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const listening = (port) => spawnSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8' }).stdout.trim();

// A tiny app: answers every request with MARK, and starts a child so the process group has two members.
const APP = `import http from 'node:http'; import { spawn } from 'node:child_process';
spawn('sleep', ['300'], { stdio: 'ignore' });
http.createServer((q, s) => s.end('run ' + process.env.MARK)).listen(Number(process.env.PORT), '127.0.0.1');
if (process.env.SIDE) http.createServer(() => {}).listen(Number(process.env.SIDE), process.env.SIDE_HOST);`;

const made = [];
after(() => { for (const d of made) live('down', path.join(d, 'P')); }); // a failed assertion leaves nothing running

function proof() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'live-test-'));
  made.push(d);
  fs.writeFileSync(path.join(d, 'app.mjs'), APP);
  fs.mkdirSync(path.join(d, 'P'));
  return d;
}

function up(d, { mark, ttl = 5, side = [] } = {}) {
  const n = live('new', path.join(d, 'P'), '--ttl', String(ttl));
  assert.equal(n.status, 0, n.stderr);
  const v = Object.fromEntries(n.stdout.trim().split('\n').map((l) => l.split('=')));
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
  const v = Object.fromEntries(n.stdout.trim().split('\n').map((l) => l.split('=')));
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
