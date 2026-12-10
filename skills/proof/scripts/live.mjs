#!/usr/bin/env node
// The safety-critical half of a live run (references/live-run.md): unique runs, processes recorded
// with their identity before anything trusts or stops them, a guard that tears the run down on a
// signal or when its time is up, and teardown that never touches a process it can't identify.
//
//   node live.mjs new <P> [--ttl <minutes>]       clean this proof's earlier runs, make a new one; prints L=, RUN_ID=, SOCK=
//   node live.mjs port <L>                        a free loopback port (bind test from 55600), recorded
//   node live.mjs start <L> <name> [--port <n>] [--cwd <dir>] -- <command…>
//                                                 record first, then start in its own process group, logging to <L>/<name>.log
//   node live.mjs ready <L> <name> [--path <p> --marker <text>] [--timeout <s>]
//                                                 wait until the port's listener is this process and the page shows the marker
//   node live.mjs check <P|L>                     the same check once, for every ready process of the run (exit 1: don't use it)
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
const DONE = ['stopped', 'partial'];

const die = (msg, code = 1) => { process.stderr.write(`live: ${msg}\n`); process.exit(code); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z');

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
    `expires: ${run.expires} (the guard tears it down then)`,
    `stop: node ${SELF} down ${run.dir}`,
  ];
  if (run.notes?.length) head.push('', '## Notes', ...run.notes.map((l) => `- ${l}`));
  if (run.left.length) head.push('', '## Left behind (retry the stop command)', ...run.left.map((l) => `- ${l}`));
  return `${head.join('\n')}\n\n${run.procs.map((p) => procLine(p)).join('\n\n')}\n`;
}

// ---------- identity ----------

// pid → { pid, pgid, lstart, cmd } or null when no such process.
function ident(pid) {
  const r = spawnSync('ps', ['-o', 'pgid=,lstart=,command=', '-p', String(pid)], { encoding: 'utf8' });
  const line = r.stdout.trim();
  if (r.status !== 0 || !line) return null;
  const t = line.split(/\s+/);
  return { pid: Number(pid), pgid: Number(t[0]), lstart: t.slice(1, 6).join(' '), cmd: t.slice(6).join(' ') };
}

// Same start: alive with the recorded start time. The command line may still change after that
// (exec, a process title), so start() and ready() record it again once the process has settled.
const started = (rec) => {
  if (!rec?.pid) return null;
  const cur = ident(rec.pid);
  return cur && cur.lstart === rec.lstart ? cur : null;
};

// Same process as recorded: alive, same start time, same command line.
const same = (rec) => {
  if (!rec?.pid) return false;
  const cur = ident(rec.pid);
  return !!cur && cur.lstart === rec.lstart && cur.cmd === rec.cmd;
};

const groupMembers = (pgid) => spawnSync('ps', ['-A', '-o', 'pid=,pgid='], { encoding: 'utf8' }).stdout
  .split('\n').map((l) => l.trim().split(/\s+/).map(Number)).filter(([p, g]) => g === pgid && p).map(([p]) => p);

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
    if (!isRun(L) || load(L).status === 'stopped') continue;
    process.stderr.write(`live: an earlier run of this proof is ${load(L).status}: tearing it down (${L})\n`);
    down(L);
  }
}

async function cmdNew(P, opts) {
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
  const ttl = Number(opts.ttl ?? 120);
  const run = { id, proof: P, dir: L, sock, created: now(), expires: new Date(Date.now() + ttl * 60e3).toISOString(),
    status: 'starting', url: null, ports: [], procs: [], left: [] };
  save(run);
  const cur = path.join(live, 'current');
  fs.rmSync(cur, { force: true });
  fs.symlinkSync(id, cur);
  // The guard: tears the run down on SIGINT/SIGTERM/SIGHUP or when it expires.
  const g = { name: 'guard', argv: [process.execPath, SELF, 'guard', L], cwd: L, status: 'starting', port: null, log: path.join(L, 'guard.log') };
  run.procs.push(g); save(run);
  const child = spawn(g.argv[0], g.argv.slice(1), { cwd: L, detached: true, stdio: ['ignore', fs.openSync(g.log, 'a'), fs.openSync(g.log, 'a')] });
  child.unref();
  Object.assign(g, record(child.pid), { status: 'running' });
  save(run);
  process.stdout.write(`L=${L}\nRUN_ID=${id}\nSOCK=${sock}\n`);
}

function record(pid) {
  const cur = ident(pid);
  if (!cur) return { pid };
  return { pid, pgid: cur.pgid, lstart: cur.lstart, cmd: cur.cmd };
}

const bindFree = (port) => new Promise((r) => {
  const s = net.createServer();
  s.once('error', () => r(false));
  s.listen(port, '127.0.0.1', () => s.close(() => r(true)));
});

async function cmdPort(L) {
  const run = load(L);
  for (let p = FIRST_PORT; p < FIRST_PORT + 400; p++) {
    if (run.ports.includes(p) || listeners(p).length) continue;
    if (await bindFree(p)) { run.ports.push(p); save(run); process.stdout.write(`${p}\n`); return; }
  }
  die('no free port from 55600 to 55999');
}

async function cmdStart(L, name, opts, argv) {
  if (!argv.length) die('start needs a command after --');
  const run = load(L);
  if (DONE.includes(run.status) || run.status === 'stopping') die(`run is ${run.status}`);
  if (run.procs.some((p) => p.name === name)) die(`a process named ${name} is already recorded`);
  const p = { name, argv, cwd: path.resolve(opts.cwd ?? '.'), status: 'starting', port: opts.port ? Number(opts.port) : null, log: path.join(L, `${name}.log`) };
  if (p.port && !run.ports.includes(p.port)) die(`port ${p.port} was not given by "live.mjs port"`);
  run.procs.push(p); save(run); // record first, then start
  const out = fs.openSync(p.log, 'a');
  const child = spawn(argv[0], argv.slice(1), { cwd: p.cwd, detached: true, stdio: ['ignore', out, out],
    env: { ...process.env, PROOF_LIVE_RUN: L, PROOF_RUN_ID: run.id } });
  child.on('error', (e) => die(`${name} did not start: ${e.message}`));
  child.unref();
  Object.assign(p, record(child.pid), { status: 'running' });
  save(run);
  await sleep(300);
  const cur = started(p);
  if (!cur) die(`${name} exited at once; see ${p.log}:\n${tail(p.log)}`);
  p.cmd = cur.cmd; save(run);
  process.stdout.write(`${name}: pid ${p.pid}, process group ${p.pgid}\n`);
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
    if (pid !== proc.pid && !proc.listener) proc.listener = { pid, lstart: t.cur.lstart, cmd: t.cur.cmd };
  }
  const wide = groupListens(proc.pgid).filter((a) => !/^(127\.0\.0\.1|\[::1\]|localhost):\d+$/.test(a) || !run.ports.includes(Number(a.split(':').pop())));
  if (wide.length) return { ok: false, final: true, why: `${proc.name} also listens on ${wide.join(', ')}: only 127.0.0.1 on this run's ports (${run.ports.join(', ')}) is allowed; turn that listener off or bind it to a run port` };
  if (!proc.path) return { ok: true };
  try {
    const res = await fetch(`http://127.0.0.1:${proc.port}${proc.path}`, { signal: AbortSignal.timeout(5000) });
    const body = await res.text();
    if (!body.includes(proc.marker)) return { ok: false, final: true, why: `http://127.0.0.1:${proc.port}${proc.path} answers ${res.status} without the run marker "${proc.marker}": the app is not reading this run's data` };
    return { ok: true };
  } catch (e) { return { ok: false, why: `no HTTP answer yet (${e.cause?.code ?? e.message})` }; }
}

async function cmdReady(L, name, opts) {
  const run = load(L);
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
  p.ready = true;
  if (p.path) {
    run.url = `http://127.0.0.1:${p.port}`;
    fs.writeFileSync(path.join(L, 'url'), `${run.url}\n`);
  }
  if (run.procs.filter((x) => x.port).every((x) => x.ready)) run.status = 'running';
  save(run);
  process.stdout.write(`${name}: ready on 127.0.0.1:${p.port}${p.path ? `, marker found at ${p.path}` : ''}\n`);
}

const resolveRun = (arg) => {
  const a = path.resolve(arg);
  if (isRun(a)) return a;
  const cur = path.join(a, 'live', 'current');
  if (fs.existsSync(cur) && isRun(cur)) return fs.realpathSync(cur);
  die(`no live run at ${a}: start one first`);
};

async function cmdCheck(arg) {
  const L = resolveRun(arg);
  const run = load(L);
  if (run.status !== 'running') die(`run ${run.id} is ${run.status}`);
  for (const p of run.procs.filter((x) => x.ready)) {
    const r = await probe(run, p);
    if (!r.ok) die(`do not use this run: ${r.why}`);
  }
  process.stdout.write(`run ${run.id} is this proof's: ${run.url ?? 'no app'}\n`);
}

// ---------- teardown ----------

function lock(L) {
  const f = path.join(L, '.down.lock');
  try { fs.writeFileSync(f, String(process.pid), { flag: 'wx' }); return f; } catch {}
  const holder = Number(fs.readFileSync(f, 'utf8'));
  if (holder && ident(holder)) return null; // someone is tearing it down now
  fs.writeFileSync(f, String(process.pid));
  return f;
}

// Stops only what still has the recorded identity: the process (its whole group while it leads it)
// and its recorded listener. A reused pid or a group whose leader is gone is reported, never signalled.
function stopProc(p, left, notes) {
  if (!p.pid) return;
  const leader = same(p);
  const targets = [];
  if (leader) targets.push(p.pgid === p.pid ? -p.pid : p.pid);
  if (p.listener && same(p.listener)) targets.push(p.listener.pid);
  const cur = ident(p.pid);
  if (!leader && cur?.lstart === p.lstart) {
    left.push(`${p.name}: pid ${p.pid} started as recorded but its command line is now "${cur.cmd}", not "${p.cmd}"; not signalled, check it by hand`);
  } else if (!leader && cur) {
    notes.push(`${p.name}: pid ${p.pid} is now another process (${cur.cmd}, started ${cur.lstart}); not this run's, left alone`);
  } else if (!leader && p.pgid) {
    const rest = groupMembers(p.pgid).filter((x) => x !== p.listener?.pid);
    if (rest.length) left.push(`${p.name}: process group ${p.pgid} still has pids ${rest.join(' ')} but its recorded leader is gone, so they can't be identified as this run's; not signalled`);
  }
  for (const sig of ['SIGTERM', 'SIGKILL']) {
    for (const t of targets) { try { process.kill(t, sig); } catch {} }
    const end = Date.now() + (sig === 'SIGTERM' ? 5000 : 2000);
    while (Date.now() < end && alive(p, leader)) spawnSync('sleep', ['0.1']);
    if (!alive(p, leader)) break;
  }
  if (alive(p, leader)) left.push(`${p.name}: still running (pid ${p.pid}${leader ? `, group ${p.pgid}: ${groupMembers(p.pgid).join(' ')}` : ''})`);
  p.status = 'stopped';
}

const alive = (p, leader) => same(p) || (leader && groupMembers(p.pgid).length > 0) || (!!p.listener && same(p.listener));

function down(L, { self } = {}) {
  const lk = lock(L);
  if (!lk) {
    for (let i = 0; i < 300 && !DONE.includes(load(L).status); i++) spawnSync('sleep', ['0.1']);
    return load(L);
  }
  const run = load(L);
  if (run.status === 'stopped') { fs.rmSync(lk, { force: true }); return run; }
  run.status = 'stopping'; run.left = []; save(run);
  const left = []; const notes = [];
  for (const p of [...run.procs].reverse()) {
    if (p.pid === self) { p.status = 'stopped'; continue; }
    stopProc(p, left, notes);
  }
  for (const port of run.ports) {
    for (const pid of listeners(port)) {
      const mine = run.procs.some((p) => (p.listener?.pid === pid && same(p.listener)) || (same(p) && ident(pid)?.pgid === p.pgid));
      if (mine) left.push(`port ${port}: still held by this run's pid ${pid}`);
      else notes.push(`port ${port}: held by pid ${pid} (${ident(pid)?.cmd ?? 'gone'}), which is not this run's; left alone`);
    }
  }
  const keep = new Set(['run.json', 'live.md', '.down.lock', 'seed.sql']);
  for (const f of fs.readdirSync(L)) {
    if (keep.has(f) || f.startsWith('seed.')) continue;
    fs.rmSync(path.join(L, f), { recursive: true, force: true });
  }
  if (/^\/tmp\/proof-[A-Za-z0-9]{6}$/.test(run.sock)) fs.rmSync(run.sock, { recursive: true, force: true });
  else left.push(`socket dir ${run.sock}: not a /tmp/proof-XXXXXX dir; left alone`);
  const cur = path.join(run.proof, 'live', 'current');
  try { if (fs.readlinkSync(cur) === run.id) fs.rmSync(cur); } catch {}
  run.left = left; run.notes = notes;
  run.status = left.length ? 'partial' : 'stopped';
  run.stopped = now();
  save(run);
  fs.rmSync(lk, { force: true });
  return run;
}

function cmdDown(arg) {
  const a = path.resolve(arg);
  const runs = isRun(a) ? [a] : fs.existsSync(path.join(a, 'live'))
    ? fs.readdirSync(path.join(a, 'live')).map((d) => path.join(a, 'live', d)).filter((d) => d !== path.join(a, 'live', 'current') && isRun(d))
    : [];
  if (!runs.length) die(`no live run at ${a}`);
  let bad = 0;
  for (const L of runs) {
    if (load(L).status === 'stopped') continue;
    const run = down(L);
    for (const n of run.notes ?? []) process.stdout.write(`${run.id}: ${n}\n`);
    process.stdout.write(`${run.id}: ${run.status}${run.left.length ? `\n  ${run.left.join('\n  ')}\n  retry: node ${SELF} down ${L}` : ''}\n`);
    if (run.status !== 'stopped') bad = 1;
  }
  process.exit(bad);
}

async function cmdGuard(L) {
  let busy = false;
  const stop = (why) => {
    if (busy) return;
    busy = true;
    const st = load(L).status;
    if (st !== 'stopping' && !DONE.includes(st)) { process.stdout.write(`${now()} ${why}: tearing down\n`); down(L, { self: process.pid }); }
    process.exit(0);
  };
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => stop(s));
  for (;;) {
    let run;
    try { run = load(L); } catch { process.exit(0); }
    if (DONE.includes(run.status)) process.exit(0);
    if (run.status !== 'stopping' && Date.now() > Date.parse(run.expires)) stop('expired');
    await sleep(1000);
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

const [cmd, ...args] = process.argv.slice(2);
const { opts, pos, rest } = parse(args);
const need = (n, usage) => { if (pos.length < n) die(`usage: node live.mjs ${usage}`, 2); };
switch (cmd) {
  case 'new': need(1, 'new <P> [--ttl <minutes>]'); await cmdNew(pos[0], opts); break;
  case 'port': need(1, 'port <L>'); await cmdPort(path.resolve(pos[0])); break;
  case 'start': need(2, 'start <L> <name> [--port <n>] [--cwd <dir>] -- <command…>'); await cmdStart(path.resolve(pos[0]), pos[1], opts, rest); break;
  case 'ready': need(2, 'ready <L> <name> [--path <p> --marker <text>] [--timeout <s>]'); await cmdReady(path.resolve(pos[0]), pos[1], opts); break;
  case 'check': need(1, 'check <P|L>'); await cmdCheck(pos[0]); break;
  case 'down': need(1, 'down <P|L>'); cmdDown(pos[0]); break;
  case 'guard': need(1, 'guard <L>'); await cmdGuard(path.resolve(pos[0])); break;
  default: die('commands: new, port, start, ready, check, down', 2);
}
