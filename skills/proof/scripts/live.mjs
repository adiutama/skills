#!/usr/bin/env node
// The safety-critical half of a live run (references/live-run.md): unique runs, processes recorded
// with their identity before anything trusts or stops them, a guard that tears the run down on a
// signal or when its time is up, and teardown that never touches a process it can't identify.
//
//   node live.mjs new <P> [--ttl <minutes>]       clean this proof's earlier runs, make a new one; prints shell-quoted L=, RUN_ID=, SOCK=
//   node live.mjs port <L>                        a free loopback port (bind test from 55600), recorded
//   node live.mjs start <L> <name> [--port <n>] [--cwd <dir>] -- <command…>
//                                                 record first, then start in its own process group, logging to <L>/<name>.log
//   node live.mjs ready <L> <name> [--path <p> --marker <text>] [--timeout <s>]
//                                                 wait until the port's listener is this process and the page shows the marker
//   node live.mjs check <P|L>                     the same check once, for every ready process of the run (exit 1: don't use it); renews the run's time
//   node live.mjs touch <P|L> [--ttl <minutes>]   renew the run's time without checking it
//   node live.mjs down <P|L>                      tear down (a proof: every run of it not yet stopped)
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SELF = fileURLToPath(import.meta.url);
const SOCK_MAX = 103; // macOS sun_path limit, without the trailing NUL
const SOCK_NAME = '.s.PGSQL.65535.lock'; // the longest socket file name a server puts in the socket dir
const FIRST_PORT = 55600;
const TTL = 60; // minutes; check and touch renew it
const DONE = ['stopped', 'partial'];
const CLOSED = ['stopping', ...DONE]; // only teardown writes a run in these states

class Refused extends Error {}
const die = (msg, code = 1) => { process.stderr.write(`live: ${msg}\n`); process.exit(code); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z');
const quote = (v) => `'${String(v).replace(/'/g, `'\\''`)}'`;
// Tests move time with PROOF_LIVE_CLOCK_FILE (milliseconds to add) and poll faster with PROOF_LIVE_TICK_MS.
const clock = () => {
  let skew = 0;
  try { if (process.env.PROOF_LIVE_CLOCK_FILE) skew = Number(fs.readFileSync(process.env.PROOF_LIVE_CLOCK_FILE, 'utf8')) || 0; } catch {}
  return Date.now() + skew;
};
const TICK = Number(process.env.PROOF_LIVE_TICK_MS || 1000);

// ---------- the system calls teardown makes (tests swap them) ----------

// pid → { pid, pgid, lstart, cmd } or null when no such process.
function ident(pid) {
  const r = spawnSync('ps', ['-o', 'pgid=,lstart=,command=', '-p', String(pid)], { encoding: 'utf8' });
  const line = r.stdout.trim();
  if (r.status !== 0 || !line) return null;
  const t = line.split(/\s+/);
  return { pid: Number(pid), pgid: Number(t[0]), lstart: t.slice(1, 6).join(' '), cmd: t.slice(6).join(' ') };
}

const groupMembers = (pgid) => spawnSync('ps', ['-A', '-o', 'pid=,pgid='], { encoding: 'utf8' }).stdout
  .split('\n').map((l) => l.trim().split(/\s+/).map(Number)).filter(([p, g]) => g === pgid && p).map(([p]) => p);

export const sys = {
  ident,
  groupMembers,
  kill: (pid, sig) => process.kill(pid, sig),
  pause: (ms) => spawnSync('sleep', [String(ms / 1000)]),
};

// ---------- the record: run.json is the source, live.md the readable copy ----------

const runFile = (L) => path.join(L, 'run.json');
const isRun = (dir) => fs.existsSync(runFile(dir));
const load = (L) => JSON.parse(fs.readFileSync(runFile(L), 'utf8'));

function save(run) {
  const tmp = `${runFile(run.dir)}.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(run, null, 2));
  fs.renameSync(tmp, runFile(run.dir));
  fs.writeFileSync(path.join(run.dir, 'live.md'), liveMd(run));
}

// A lock file holds its owner as "<pid> <start time>". Take it, or take over one whose owner is gone:
// the abandoned file is moved aside atomically and checked to be the one seen dead, so a lock a
// live process just took is never removed. Returns false while a live owner holds it.
const me = () => `${process.pid} ${ident(process.pid)?.lstart}`;
const ownerAlive = (held) => {
  const [pid, ...ls] = held.split(' ');
  return !!started({ pid: Number(pid), lstart: ls.join(' ') });
};
// The lock is written whole to a temp file, then link()ed into place: it never exists half-written.
// An empty or unreadable lock counts as held. A takeover that moved a live lock aside and can't put
// it back (a third process took the name meanwhile) leaves <lock>.conflict, so teardown keeps the files.
export function acquire(f) {
  const mine = me();
  for (;;) {
    const tmp = `${f}.${process.pid}.${crypto.randomBytes(3).toString('hex')}`;
    fs.writeFileSync(tmp, mine);
    try { fs.linkSync(tmp, f); return mine; } catch (e) { if (e.code !== 'EEXIST') throw e; } finally { fs.rmSync(tmp, { force: true }); }
    let held;
    try { held = fs.readFileSync(f, 'utf8'); } catch (e) { if (e.code === 'ENOENT') continue; return null; } // released meanwhile: retry
    if (!held.trim() || ownerAlive(held)) return null;
    // An owner that just released and exited looks dead too: take over only a lock that is still
    // there, unchanged, after a short grace.
    spawnSync('sleep', ['0.05']);
    let again;
    try { again = fs.readFileSync(f, 'utf8'); } catch (e) { if (e.code === 'ENOENT') continue; return null; }
    if (again !== held) continue;
    const aside = `${f}.${process.pid}.${crypto.randomBytes(3).toString('hex')}`;
    try { fs.renameSync(f, aside); } catch (e) { if (e.code === 'ENOENT') continue; throw e; }
    if (fs.readFileSync(aside, 'utf8') === held) { fs.rmSync(aside, { force: true }); continue; }
    try { fs.linkSync(aside, f); } catch { fs.writeFileSync(`${f}.conflict`, `${now()} ${mine} moved a live lock aside and could not put it back\n`, { flag: 'a' }); }
    fs.rmSync(aside, { force: true });
  }
}
// Still ours: the lock holds exactly what we wrote.
export const holds = (f, mine) => { try { return fs.readFileSync(f, 'utf8') === mine; } catch { return false; } };
export const release = (f, mine) => { if (holds(f, mine)) fs.rmSync(f, { force: true }); };

// One writer at a time: a short lock around load → change → save, so no command saves a stale copy.
function withState(L, fn) {
  const f = path.join(L, '.state.lock');
  let mine;
  for (let i = 0; !(mine = acquire(f)); i++) {
    if (i > 200) die(`the record of ${L} stays locked`);
    spawnSync('sleep', ['0.05']);
  }
  try { return fn(); } finally { release(f, mine); }
}

// Change the run unless a teardown has begun: then nothing but teardown may write it.
function update(L, fn) {
  return withState(L, () => {
    const run = load(L);
    if (CLOSED.includes(run.status)) throw new Refused(`run ${run.id} is ${run.status}`);
    const r = fn(run);
    save(run);
    return r;
  });
}

const procLine = (p) => [
  `## ${p.name}`,
  `status: ${p.status}`,
  `command: ${p.argv.join(' ')}   (from ${p.cwd})`,
  `pid: ${p.pid ?? '-'} · pgid: ${p.pgid ?? '-'} · started ${p.lstart ?? '-'}`,
  ...(p.listener ? [`listener: pid ${p.listener.pid} · started ${p.listener.lstart} · ${p.listener.cmd}`] : []),
  `port: ${p.port ?? 'none'} · log: ${p.log ?? 'none'}`,
].join('\n');

function liveMd(run) {
  const head = [
    `# Live run ${run.id}`,
    `status: ${run.status}`,
    `proof: ${run.proof}`,
    `app: ${run.url ?? 'not ready'}`,
    `socket dir: ${run.sock}`,
    `ports: ${run.ports.join(', ') || 'none'}`,
    `expires: ${run.expires} (the guard tears it down then; check and touch renew it by ${run.ttl} min)`,
    `stop: node ${quote(SELF)} down ${quote(run.dir)}`,
  ];
  if (run.notes?.length) head.push('', '## Notes', ...run.notes.map((l) => `- ${l}`));
  if (run.left.length) head.push('', '## Left behind (files kept; retry the stop command)', ...run.left.map((l) => `- ${l}`));
  return `${head.join('\n')}\n\n${run.procs.map((p) => procLine(p)).join('\n\n')}\n`;
}

// ---------- identity ----------

// Same start: alive with the recorded start time. The command line may still change after that
// (exec, a process title), so start() and ready() record it again once the process has settled.
const started = (rec, s = sys) => {
  if (!rec?.pid) return null;
  const cur = s.ident(rec.pid);
  return cur && cur.lstart === rec.lstart ? cur : null;
};

// Same process as recorded: alive, same start time, command line and process group.
const same = (rec, s = sys) => {
  const cur = started(rec, s);
  return !!cur && cur.cmd === rec.cmd && (rec.pgid === undefined || cur.pgid === rec.pgid);
};

function record(pid, s = sys) {
  const cur = s.ident(pid);
  return cur ? { pid, pgid: cur.pgid, lstart: cur.lstart, cmd: cur.cmd } : { pid };
}

function listeners(port) {
  const r = spawnSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8' });
  return [...new Set(r.stdout.split('\n').filter(Boolean).map(Number))];
}

// Every TCP address a process group listens on, as host:port.
const groupListens = (pgid) => spawnSync('lsof', ['-nP', '-a', '-g', String(pgid), '-iTCP', '-sTCP:LISTEN', '-Fn'], { encoding: 'utf8' }).stdout
  .split('\n').filter((l) => l.startsWith('n')).map((l) => l.slice(1));

// A listener is this run's when it is a recorded process with its identity, or a member of the
// recorded process group while that group's leader is still the recorded process.
function trusted(proc, pid) {
  const cur = ident(pid);
  if (!cur) return { ok: false, why: `pid ${pid} is gone` };
  if (proc.listener && proc.listener.pid === pid && same(proc.listener)) return { ok: true, cur };
  if (cur.pgid === proc.pgid && same(proc)) return { ok: true, cur };
  return { ok: false, cur, why: `port ${proc.port} is held by pid ${pid} (${cur.cmd}, started ${cur.lstart}), which is not this run's` };
}

// ---------- commands ----------

function cleanProof(P) {
  const live = path.join(P, 'live');
  if (!fs.existsSync(live)) return;
  for (const d of fs.readdirSync(live)) {
    const L = path.join(live, d);
    if (d === 'current' || !isRun(L) || load(L).status === 'stopped') continue;
    process.stderr.write(`live: an earlier run of this proof is ${load(L).status}: tearing it down (${L})\n`);
    down(L);
  }
}

function cmdNew(P, opts) {
  P = path.resolve(P);
  if (!fs.existsSync(P)) die(`no proof folder ${P}`);
  cleanProof(P);
  const live = path.join(P, 'live');
  fs.mkdirSync(live, { recursive: true });
  const d = new Date(); const two = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
  const id = `${stamp}-${crypto.randomBytes(3).toString('hex')}`;
  const L = path.join(live, id);
  fs.mkdirSync(L); // exclusive: fails when it exists
  const sock = fs.mkdtempSync('/tmp/proof-');
  if (path.join(sock, SOCK_NAME).length > SOCK_MAX) die(`socket dir ${sock} is too long for a Unix socket`);
  const ttl = Number(opts.ttl ?? TTL);
  const g = { name: 'guard', argv: [process.execPath, SELF, 'guard', L], cwd: L, status: 'starting', port: null, log: path.join(L, 'guard.log') };
  save({ id, proof: P, dir: L, sock, created: now(), ttl, expires: new Date(clock() + ttl * 60e3).toISOString(),
    status: 'starting', url: null, ports: [], procs: [g], left: [] });
  const cur = path.join(live, 'current');
  fs.rmSync(cur, { force: true });
  fs.symlinkSync(id, cur);
  // The guard: tears the run down on SIGINT/SIGTERM/SIGHUP, when it expires, or when a teardown was abandoned.
  const child = spawn(g.argv[0], g.argv.slice(1), { cwd: L, detached: true, stdio: ['ignore', fs.openSync(g.log, 'a'), fs.openSync(g.log, 'a')] });
  child.unref();
  update(L, (run) => Object.assign(run.procs[0], record(child.pid), { status: 'running' }));
  process.stdout.write(`L=${quote(L)}\nRUN_ID=${quote(id)}\nSOCK=${quote(sock)}\n`);
}

const bindFree = (port) => new Promise((r) => {
  const s = net.createServer();
  s.once('error', () => r(false));
  s.listen(port, '127.0.0.1', () => s.close(() => r(true)));
});

async function cmdPort(L) {
  for (let p = FIRST_PORT; p < FIRST_PORT + 400; p++) {
    if (load(L).ports.includes(p) || listeners(p).length || !(await bindFree(p))) continue;
    const got = update(L, (run) => !run.ports.includes(p) && run.ports.push(p));
    if (got) { process.stdout.write(`${p}\n`); return; }
  }
  die('no free port from 55600 to 55999');
}

async function cmdStart(L, name, opts, argv) {
  if (!argv.length) die('start needs a command after --');
  const p = { name, argv, cwd: path.resolve(opts.cwd ?? '.'), status: 'starting', port: opts.port ? Number(opts.port) : null, log: path.join(L, `${name}.log`) };
  update(L, (run) => { // record first, then start
    if (run.procs.some((x) => x.name === name)) throw new Refused(`a process named ${name} is already recorded`);
    if (p.port && !run.ports.includes(p.port)) throw new Refused(`port ${p.port} was not given by "live.mjs port"`);
    run.procs.push(p);
  });
  const out = fs.openSync(p.log, 'a');
  const pidFile = path.join(L, `${name}.pid`);
  // The child writes its own pid before it execs the command, so even a start killed right after
  // the spawn leaves a pid on disk; teardown reads it for an entry that never got its identity.
  const child = spawn('/bin/sh', ['-c', 'echo $$ > "$0" && exec "$@"', pidFile, ...argv], { cwd: p.cwd, detached: true, stdio: ['ignore', out, out],
    env: { ...process.env, PROOF_LIVE_RUN: L, PROOF_RUN_ID: path.basename(L) } });
  try { if (child.pid) fs.writeFileSync(pidFile, `${child.pid}\n`); } catch {} // the child's own write decides whether it runs
  child.on('error', (e) => die(`${name} did not start: ${e.message}`));
  child.unref();
  Object.assign(p, record(child.pid), { status: 'running' });
  const keep = () => update(L, (run) => Object.assign(run.procs.find((x) => x.name === name), p));
  try { keep(); } catch (e) {
    if (!(e instanceof Refused)) throw e;
    // A teardown began while this started: stop the child while it is still unreaped, then let
    // teardown settle the record (anything of it still alive makes the run partial).
    await stopOwnChild(child);
    down(L);
    die(`${e.message}: stopped ${name} again; see ${L}/live.md`);
  }
  await sleep(300);
  const cur = started(p);
  if (!cur) die(`${name} exited at once; see ${p.log}:\n${tail(p.log)}`);
  p.cmd = cur.cmd;
  keep();
  process.stdout.write(`${name}: pid ${p.pid}, process group ${p.pgid}\n`);
}

// Signals our own child's group only while the child is unreaped: until then neither its pid nor its
// group id can be reused. Once reaped, it is never signalled again.
export async function stopOwnChild(child, s = { kill: (pid, sig) => process.kill(pid, sig), wait: sleep }) {
  const unreaped = () => child.exitCode === null && child.signalCode === null;
  for (const [sig, ms] of [['SIGTERM', 2000], ['SIGKILL', 500]]) {
    if (!unreaped()) return true;
    try { s.kill(-child.pid, sig); } catch {}
    for (let i = 0; i < ms / 50 && unreaped(); i++) await s.wait(50);
  }
  return !unreaped();
}

const tail = (f) => { try { return fs.readFileSync(f, 'utf8').split('\n').slice(-15).join('\n'); } catch { return ''; } };

async function probe(run, proc, settle = false) {
  const cur = settle && started(proc);
  if (cur) proc.cmd = cur.cmd;
  if (!same(proc)) return { ok: false, final: true, why: `${proc.name} (pid ${proc.pid}) is not running as recorded` };
  const pids = listeners(proc.port);
  if (!pids.length) return { ok: false, why: `nothing listens on ${proc.port} yet` };
  for (const pid of pids) {
    const t = trusted(proc, pid);
    if (!t.ok) return { ok: false, final: true, why: t.why };
    if (pid !== proc.pid && !proc.listener) proc.listener = { pid, pgid: t.cur.pgid, lstart: t.cur.lstart, cmd: t.cur.cmd };
  }
  const wide = groupListens(proc.pgid).filter((a) => !/^(127\.0\.0\.1|\[::1\]|localhost):\d+$/.test(a) || !run.ports.includes(Number(a.split(':').pop())));
  if (wide.length) return { ok: false, final: true, why: `${proc.name} also listens on ${wide.join(', ')}: only 127.0.0.1 on this run's ports (${run.ports.join(', ')}) is allowed; turn that listener off or bind it to a run port` };
  if (!proc.path) return { ok: true };
  try {
    const res = await fetch(`http://127.0.0.1:${proc.port}${proc.path}`, { signal: AbortSignal.timeout(5000) });
    const body = await res.text();
    if (!body.includes(proc.marker)) return { ok: false, final: true, why: `http://127.0.0.1:${proc.port}${proc.path} answers ${res.status} without the run marker "${proc.marker}": the app is not reading this run's data, or the walk changed the marker record` };
    return { ok: true };
  } catch (e) { return { ok: false, why: `no HTTP answer yet (${e.cause?.code ?? e.message})` }; }
}

async function cmdReady(L, name, opts) {
  const run = load(L);
  if (CLOSED.includes(run.status)) throw new Refused(`run ${run.id} is ${run.status}`);
  const p = run.procs.find((x) => x.name === name);
  if (!p) die(`no process named ${name}`);
  if (!p.port) die(`${name} has no port`);
  if (opts.path && !opts.marker) die('--path needs --marker');
  Object.assign(p, opts.path ? { path: opts.path, marker: opts.marker } : {});
  const until = Date.now() + Number(opts.timeout ?? 120) * 1000;
  let r;
  while (Date.now() < until) {
    r = await probe(run, p, true);
    if (r.ok || r.final) break;
    await sleep(500);
  }
  if (!r.ok) die(`${name} is not ready: ${r.why}${r.final ? '' : ' (timed out)'}\n${tail(p.log)}`);
  update(L, (cur) => {
    Object.assign(cur.procs.find((x) => x.name === name), { cmd: p.cmd, listener: p.listener, path: p.path, marker: p.marker, ready: true });
    if (p.path) {
      cur.url = `http://127.0.0.1:${p.port}`;
      fs.writeFileSync(path.join(L, 'url'), `${cur.url}\n`);
    }
    if (cur.procs.filter((x) => x.port).every((x) => x.ready)) cur.status = 'running';
  });
  process.stdout.write(`${name}: ready on 127.0.0.1:${p.port}${p.path ? `, marker found at ${p.path}` : ''}\n`);
}

const resolveRun = (arg) => {
  const a = path.resolve(arg);
  if (isRun(a)) return a;
  const cur = path.join(a, 'live', 'current');
  if (fs.existsSync(cur) && isRun(cur)) return fs.realpathSync(cur);
  die(`no live run at ${a}: start one first`);
};

const renew = (L, ttl) => update(L, (run) => {
  if (ttl) run.ttl = Number(ttl);
  run.expires = new Date(clock() + run.ttl * 60e3).toISOString();
  return run.expires;
});

async function cmdCheck(arg) {
  const L = resolveRun(arg);
  const run = load(L);
  if (run.status !== 'running') die(`run ${run.id} is ${run.status}`);
  for (const p of run.procs.filter((x) => x.ready)) {
    const r = await probe(run, p);
    if (!r.ok) die(`do not use this run: ${r.why}`);
  }
  const until = renew(L);
  process.stdout.write(`run ${run.id} is this proof's: ${run.url ?? 'no app'} (runs until ${until})\n`);
}

function cmdTouch(arg, opts) {
  const L = resolveRun(arg);
  process.stdout.write(`run ${path.basename(L)} runs until ${renew(L, opts.ttl)}\n`);
}

// ---------- teardown ----------

const lockFile = (L) => path.join(L, '.down.lock');
const lockOwnerAlive = (L) => { try { return ownerAlive(fs.readFileSync(lockFile(L), 'utf8')); } catch { return false; } };
const lock = (L) => acquire(lockFile(L)); // null: someone is tearing it down now

// Stops only what still has its recorded identity, checked again right before every signal: the
// recorded process and the members of its group (snapshotted while it still leads the group), and
// its recorded listener. A reused pid, or a group whose leader is gone, is reported and never signalled.
export function stopProc(p, left, notes, s = sys, keep = []) {
  if (!p.pid) return;
  // what is left alive is saved with its identity, so a retry re-checks it instead of forgetting it
  const hold = (msg, ...pids) => {
    left.push(msg);
    for (const pid of pids) { const c = s.ident(pid); if (c) keep.push({ name: p.name, pid, lstart: c.lstart }); }
  };
  const leader = same(p, s);
  const cur = s.ident(p.pid);
  if (!leader && cur?.lstart === p.lstart) {
    hold(`${p.name}: pid ${p.pid} started as recorded but its command line is now "${cur.cmd}", not "${p.cmd}"; not signalled, check it by hand`, p.pid);
  } else if (!leader && cur) {
    notes.push(`${p.name}: pid ${p.pid} is now another process (${cur.cmd}, started ${cur.lstart}); not this run's, left alone`);
  } else if (!leader && p.pgid) {
    const rest = s.groupMembers(p.pgid).filter((x) => x !== p.listener?.pid);
    if (rest.length) hold(`${p.name}: process group ${p.pgid} still has pids ${rest.join(' ')} but its recorded leader is gone, so they can't be identified as this run's; not signalled`, ...rest);
  }
  const targets = [];
  const add = (t) => { if (t.lstart && !targets.some((x) => x.pid === t.pid && x.lstart === t.lstart)) targets.push(t); };
  const snap = () => {
    // a member counts only while its own process group is still the recorded one
    if (same(p, s)) for (const pid of s.groupMembers(p.pgid)) { const r = record(pid, s); if (r.pgid === p.pgid) add(r); }
    if (p.listener && same(p.listener, s)) add(p.listener);
  };
  // Alive = same pid and start time. One that changed its command line or group is still alive
  // but no longer confirmed: it is waited for, never signalled.
  const anyAlive = () => targets.some((t) => started(t, s));
  snap();
  for (const [sig, rounds] of [['SIGTERM', 50], ['SIGKILL', 20]]) {
    snap(); // members forked since, while the leader is still the recorded one
    for (const t of targets) if (same(t, s)) { try { s.kill(t.pid, sig); } catch {} }
    for (let i = 0; i < rounds && anyAlive(); i++) s.pause(100);
    if (!anyAlive()) break;
  }
  for (const t of targets) {
    if (same(t, s)) hold(`${p.name}: pid ${t.pid} (${t.cmd}) still running`, t.pid);
    else if (started(t, s)) hold(`${p.name}: pid ${t.pid} is still running but changed its command line or process group while stopping (now "${s.ident(t.pid)?.cmd}"); not signalled, check it by hand`, t.pid);
  }
  if (leader) {
    const rest = s.groupMembers(p.pgid).filter((x) => !targets.some((t) => t.pid === x));
    if (rest.length) hold(`${p.name}: process group ${p.pgid} still has pids ${rest.join(' ')} that started while it was stopping; not identified, not signalled`, ...rest);
  }
  p.status = 'stopped';
}

// An entry recorded before its spawn but never given its identity: its pid file says which pid it
// got. Anything alive under that pid or its group may be the run's: reported, never signalled. No
// pid file but a log (opened just before the spawn) means it may have started unseen: also left.
function unrecorded(p, L, left, keep, s = sys) {
  const f = path.join(L, `${p.name}.pid`);
  for (let i = 0; i < 20 && !fs.existsSync(f); i++) s.pause(100); // a start may be between record and spawn
  let pid;
  try { pid = Number(fs.readFileSync(f, 'utf8').trim()); } catch {}
  if (!pid) {
    if (p.log && fs.existsSync(p.log)) left.push(`${p.name}: its start opened ${p.log} but left no pid file, so it may have started; not identified, check it by hand`);
    return;
  }
  const alive = [...new Set([...(s.ident(pid) ? [pid] : []), ...s.groupMembers(pid)])];
  if (alive.length) {
    left.push(`${p.name}: started but never recorded with its identity; pid ${pid} or its group (${alive.join(' ')}) is alive and may be this run's: not signalled, check it by hand`);
    for (const x of alive) { const c = s.ident(x); if (c) keep.push({ name: p.name, pid: x, lstart: c.lstart }); }
  }
}

function down(L, { self, ifExpired = false } = {}) {
  const mine = lock(L);
  if (!mine) {
    for (let i = 0; i < 300 && !DONE.includes(load(L).status) && lockOwnerAlive(L); i++) spawnSync('sleep', ['0.1']);
    if (DONE.includes(load(L).status) || lockOwnerAlive(L)) return load(L); // done, or still another's teardown
    return down(L, { self }); // its owner died mid-way: take it over
  }
  const run = withState(L, () => {
    const r = load(L);
    // The guard decides expiry again here, under the lock a renewal also takes: a check or touch
    // that won the race keeps the run.
    if (ifExpired && !CLOSED.includes(r.status) && clock() <= Date.parse(r.expires)) return null;
    if (r.status !== 'stopped') { r.status = 'stopping'; save(r); }
    return r;
  });
  if (!run || run.status === 'stopped') { release(lockFile(L), mine); return run; }
  const left = []; const notes = []; const keep = [];
  // What an earlier teardown left alive, by its saved identity: still running → still left.
  for (const u of run.unresolved ?? []) {
    if (started(u)) { left.push(`${u.name}: pid ${u.pid} (started ${u.lstart}), left by an earlier teardown, still runs; not signalled, check it by hand`); keep.push(u); }
  }
  for (const p of [...run.procs].reverse()) {
    if (self && p.pid === self) { p.status = 'stopped'; continue; }
    if (!p.pid) { unrecorded(p, L, left, keep); p.status = 'stopped'; continue; }
    stopProc(p, left, notes, sys, keep);
  }
  for (const port of run.ports) {
    for (const pid of listeners(port)) {
      const ours = run.procs.some((p) => (p.listener?.pid === pid && same(p.listener)) || (same(p) && ident(pid)?.pgid === p.pgid));
      if (ours) left.push(`port ${port}: still held by this run's pid ${pid}`), keep.push({ name: `port ${port}`, pid, lstart: ident(pid)?.lstart });
      else notes.push(`port ${port}: held by pid ${pid} (${ident(pid)?.cmd ?? 'gone'}), which is not this run's; left alone`);
    }
  }
  // Two owners of a lock (the out-of-scope takeover race happened): another process may have acted
  // on the run meanwhile, so this pass deletes nothing; the retry runs under a clean lock.
  const conflicts = fs.readdirSync(L).filter((x) => x.endsWith('.lock.conflict'));
  if (!holds(lockFile(L), mine) || conflicts.length) {
    left.push(`the teardown lock was not ours alone (${conflicts.join(', ') || '.down.lock changed hands'}); nothing deleted, retry`);
    for (const c of conflicts) { notes.push(fs.readFileSync(path.join(L, c), 'utf8').trim()); fs.rmSync(path.join(L, c), { force: true }); }
  }
  // Something of the run is still up: keep its data, logs, socket dir and current for the retry.
  if (!left.length) {
    for (const f of fs.readdirSync(L)) {
      if (['run.json', 'live.md'].includes(f) || f.startsWith('.down.lock') || f.startsWith('.state.lock') || f.startsWith('seed.')) continue;
      fs.rmSync(path.join(L, f), { recursive: true, force: true });
    }
    if (/^\/tmp\/proof-[A-Za-z0-9]{6}$/.test(run.sock)) fs.rmSync(run.sock, { recursive: true, force: true });
    else notes.push(`socket dir ${run.sock}: not a /tmp/proof-XXXXXX dir; left alone`);
    const cur = path.join(run.proof, 'live', 'current');
    try { if (fs.readlinkSync(cur) === run.id) fs.rmSync(cur); } catch {}
  }
  Object.assign(run, { left, notes, unresolved: keep, status: left.length ? 'partial' : 'stopped', stopped: now() });
  withState(L, () => save(run));
  release(lockFile(L), mine);
  return run;
}

function cmdDown(arg) {
  const a = path.resolve(arg);
  const runs = isRun(a) ? [a] : fs.existsSync(path.join(a, 'live'))
    ? fs.readdirSync(path.join(a, 'live')).filter((d) => d !== 'current').map((d) => path.join(a, 'live', d)).filter(isRun)
    : [];
  if (!runs.length) die(`no live run at ${a}`);
  let bad = 0;
  for (const L of runs) {
    if (load(L).status === 'stopped') continue;
    const run = down(L);
    for (const n of run.notes ?? []) process.stdout.write(`${run.id}: ${n}\n`);
    process.stdout.write(`${run.id}: ${run.status}${run.left.length ? `\n  ${run.left.join('\n  ')}\n  files kept; retry: node ${quote(SELF)} down ${quote(L)}` : ''}\n`);
    if (run.status !== 'stopped') bad = 1;
  }
  process.exit(bad);
}

async function cmdGuard(L) {
  let busy = false;
  const stop = (why, opts = {}) => {
    if (busy) return;
    busy = true;
    const st = load(L).status;
    if (opts.takeOver || !CLOSED.includes(st)) {
      const run = down(L, { self: process.pid, ifExpired: !!opts.ifExpired });
      if (!run) { busy = false; return; } // renewed just before the lock: keep guarding
      process.stdout.write(`${now()} ${why}: torn down (${run.status})\n`);
    }
    process.exit(0);
  };
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => stop(s));
  for (;;) {
    let run;
    try { run = load(L); } catch { process.exit(0); }
    if (DONE.includes(run.status)) process.exit(0);
    if (run.status === 'stopping' && !lockOwnerAlive(L)) stop('a teardown was abandoned', { takeOver: true });
    else if (run.status !== 'stopping' && clock() > Date.parse(run.expires)) stop('expired', { ifExpired: true });
    await sleep(TICK);
  }
}

// ---------- args ----------

function parse(args) {
  const opts = {}; const pos = []; let rest = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--') { rest = args.slice(i + 1); break; }
    if (args[i].startsWith('--')) opts[args[i].slice(2)] = args[++i];
    else pos.push(args[i]);
  }
  return { opts, pos, rest };
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  const { opts, pos, rest } = parse(args);
  const need = (n, usage) => { if (pos.length < n) die(`usage: node live.mjs ${usage}`, 2); };
  try {
    switch (cmd) {
      case 'new': need(1, 'new <P> [--ttl <minutes>]'); cmdNew(pos[0], opts); break;
      case 'port': need(1, 'port <L>'); await cmdPort(path.resolve(pos[0])); break;
      case 'start': need(2, 'start <L> <name> [--port <n>] [--cwd <dir>] -- <command…>'); await cmdStart(path.resolve(pos[0]), pos[1], opts, rest); break;
      case 'ready': need(2, 'ready <L> <name> [--path <p> --marker <text>] [--timeout <s>]'); await cmdReady(path.resolve(pos[0]), pos[1], opts); break;
      case 'check': need(1, 'check <P|L>'); await cmdCheck(pos[0]); break;
      case 'touch': need(1, 'touch <P|L> [--ttl <minutes>]'); cmdTouch(pos[0], opts); break;
      case 'down': need(1, 'down <P|L>'); cmdDown(pos[0]); break;
      case 'guard': need(1, 'guard <L>'); await cmdGuard(path.resolve(pos[0])); break;
      default: die('commands: new, port, start, ready, check, touch, down', 2);
    }
  } catch (e) {
    if (e instanceof Refused) die(e.message);
    throw e;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === SELF) await main();
